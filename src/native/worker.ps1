# ScreenWord native worker (Windows PowerShell 5.1)
#
# A long-lived helper process that gives the Electron main process the two
# things only Windows can do well:
#   * GDI screen capture in physical pixels (per-monitor DPI aware)
#   * Windows native OCR (Windows.Media.Ocr, WinRT)
#
# Protocol: newline-delimited JSON on stdin / stdout.
#   request  { "id": 1, "cmd": "ping" }
#   response { "id": 1, "ok": true, ... }   or   { "id": 1, "ok": false, "error": "..." }
# Commands: ping, languages, capture, crop, ocr, quit
#
# This file is deliberately pure ASCII: Windows PowerShell 5.1 decodes .ps1
# files as ANSI unless they start with a UTF-8 BOM. Non-ASCII data only ever
# travels inside JSON (ConvertTo-Json escapes it as \uXXXX).

$ErrorActionPreference = 'Stop'
[Console]::InputEncoding = New-Object System.Text.UTF8Encoding($false)
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)

Add-Type -AssemblyName System.Drawing
Add-Type -AssemblyName System.Runtime.WindowsRuntime
Add-Type -TypeDefinition @'
using System;
using System.Runtime.InteropServices;

public static class SwNative {
    [StructLayout(LayoutKind.Sequential)]
    public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }

    [StructLayout(LayoutKind.Sequential)]
    public struct POINT { public int X; public int Y; }

    [StructLayout(LayoutKind.Sequential)]
    public struct MONITORINFO { public int cbSize; public RECT rcMonitor; public RECT rcWork; public int dwFlags; }

    [DllImport("user32.dll")] public static extern bool SetProcessDpiAwarenessContext(IntPtr value);
    [DllImport("shcore.dll")] public static extern int SetProcessDpiAwareness(int value);
    [DllImport("user32.dll")] public static extern bool SetProcessDPIAware();
    [DllImport("user32.dll")] public static extern IntPtr MonitorFromPoint(POINT pt, uint flags);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern bool GetMonitorInfo(IntPtr monitor, ref MONITORINFO info);
    [DllImport("shcore.dll")] public static extern int GetDpiForMonitor(IntPtr monitor, int dpiType, out uint dpiX, out uint dpiY);
    [DllImport("user32.dll")] public static extern bool SetCursorPos(int x, int y);
    [DllImport("user32.dll")] public static extern bool GetCursorPos(out POINT pt);
    [DllImport("user32.dll")] public static extern void mouse_event(uint flags, int dx, int dy, uint data, UIntPtr extra);
    [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
    [DllImport("user32.dll")] public static extern IntPtr WindowFromPoint(POINT pt);
    [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hwnd, out RECT rect);
    [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hwnd);
    [DllImport("dwmapi.dll")] public static extern int DwmGetWindowAttribute(IntPtr hwnd, int attribute, out RECT value, int size);
    [DllImport("user32.dll", CharSet = CharSet.Unicode)] public static extern int GetClassName(IntPtr hwnd, System.Text.StringBuilder name, int maxCount);
    [DllImport("user32.dll")] public static extern IntPtr GetAncestor(IntPtr hwnd, uint flags);
    [DllImport("user32.dll")] public static extern bool SetWindowPos(IntPtr hwnd, IntPtr after, int x, int y, int cx, int cy, uint flags);
}
'@

# Pixel comparison used by the drag tests (compiled once per worker start).
Add-Type -ReferencedAssemblies System.Drawing -TypeDefinition @'
using System;
using System.Drawing;
using System.Drawing.Imaging;
using System.Runtime.InteropServices;

public static class SwImage {
    public static double DiffFraction(string pathA, string pathB, int ax, int ay, int bx, int by, int rw, int rh, int step, int threshold) {
        using (var a = new Bitmap(pathA))
        using (var b = new Bitmap(pathB)) {
            int w = Math.Min(Math.Min(a.Width - ax, b.Width - bx), rw);
            int h = Math.Min(Math.Min(a.Height - ay, b.Height - by), rh);
            if (w <= 0 || h <= 0) return 1.0;
            var da = a.LockBits(new Rectangle(ax, ay, w, h), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            var db = b.LockBits(new Rectangle(bx, by, w, h), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            try {
                var ba = new byte[da.Stride];
                var bb = new byte[db.Stride];
                long diff = 0, total = 0;
                for (int y = 0; y < h; y += step) {
                    Marshal.Copy(IntPtr.Add(da.Scan0, y * da.Stride), ba, 0, da.Stride);
                    Marshal.Copy(IntPtr.Add(db.Scan0, y * db.Stride), bb, 0, db.Stride);
                    for (int x = 0; x < w; x += step) {
                        int i = x * 3;
                        int d = Math.Abs(ba[i] - bb[i]) + Math.Abs(ba[i + 1] - bb[i + 1]) + Math.Abs(ba[i + 2] - bb[i + 2]);
                        if (d > threshold) diff++;
                        total++;
                    }
                }
                return total == 0 ? 0.0 : (double)diff / total;
            } finally {
                a.UnlockBits(da);
                b.UnlockBits(db);
            }
        }
    }

    // Bounding box (x0, y0, x1, y1) of the differing pixels, or null when there are none.
    public static int[] DiffBox(string pathA, string pathB, int ax, int ay, int bx, int by, int rw, int rh, int step, int threshold) {
        using (var a = new Bitmap(pathA))
        using (var b = new Bitmap(pathB)) {
            int w = Math.Min(Math.Min(a.Width - ax, b.Width - bx), rw);
            int h = Math.Min(Math.Min(a.Height - ay, b.Height - by), rh);
            if (w <= 0 || h <= 0) return null;
            var da = a.LockBits(new Rectangle(ax, ay, w, h), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            var db = b.LockBits(new Rectangle(bx, by, w, h), ImageLockMode.ReadOnly, PixelFormat.Format24bppRgb);
            try {
                var ba = new byte[da.Stride];
                var bb = new byte[db.Stride];
                int x0 = int.MaxValue, y0 = int.MaxValue, x1 = -1, y1 = -1;
                for (int y = 0; y < h; y += step) {
                    Marshal.Copy(IntPtr.Add(da.Scan0, y * da.Stride), ba, 0, da.Stride);
                    Marshal.Copy(IntPtr.Add(db.Scan0, y * db.Stride), bb, 0, db.Stride);
                    for (int x = 0; x < w; x += step) {
                        int i = x * 3;
                        int d = Math.Abs(ba[i] - bb[i]) + Math.Abs(ba[i + 1] - bb[i + 1]) + Math.Abs(ba[i + 2] - bb[i + 2]);
                        if (d > threshold) {
                            if (x < x0) x0 = x;
                            if (x > x1) x1 = x;
                            if (y < y0) y0 = y;
                            if (y > y1) y1 = y;
                        }
                    }
                }
                return x1 < 0 ? null : new int[] { ax + x0, ay + y0, ax + x1, ay + y1 };
            } finally {
                a.UnlockBits(da);
                b.UnlockBits(db);
            }
        }
    }
}
'@

# DPI_AWARENESS_CONTEXT_PER_MONITOR_AWARE_V2 = -4. Must run before any window exists,
# so that every coordinate used below is a physical pixel.
if (-not [SwNative]::SetProcessDpiAwarenessContext([IntPtr](-4))) {
    if ([SwNative]::SetProcessDpiAwareness(2) -ne 0) { [SwNative]::SetProcessDPIAware() | Out-Null }
}

# ---- WinRT projections -------------------------------------------------
$null = [Windows.Storage.StorageFile, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Storage.FileAccessMode, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapPixelFormat, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapAlphaMode, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrResult, Windows.Foundation, ContentType=WindowsRuntime]

# Windows PowerShell 5.1 cannot await WinRT operations directly; bridge them to
# .NET tasks with System.WindowsRuntimeSystemExtensions.AsTask.
$asTaskGeneric = ([System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
    $_.Name -eq 'AsTask' -and $_.GetParameters().Count -eq 1 -and
    $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
})[0]

function Await($WinRtTask, $ResultType) {
    $asTask = $asTaskGeneric.MakeGenericMethod($ResultType)
    $netTask = $asTask.Invoke($null, @($WinRtTask))
    $netTask.Wait(-1) | Out-Null
    $netTask.Result
}

# ---- Monitors ----------------------------------------------------------
function Get-MonitorAt([int]$x, [int]$y) {
    $pt = New-Object SwNative+POINT
    $pt.X = $x
    $pt.Y = $y
    $monitor = [SwNative]::MonitorFromPoint($pt, 2)   # MONITOR_DEFAULTTONEAREST
    $info = New-Object SwNative+MONITORINFO
    $info.cbSize = [System.Runtime.InteropServices.Marshal]::SizeOf($info)
    if (-not [SwNative]::GetMonitorInfo($monitor, [ref]$info)) { throw 'GetMonitorInfo failed' }
    $dpiX = [uint32]0
    $dpiY = [uint32]0
    $dpi = 96
    if ([SwNative]::GetDpiForMonitor($monitor, 0, [ref]$dpiX, [ref]$dpiY) -eq 0 -and $dpiX -gt 0) { $dpi = [int]$dpiX }
    return @{
        x = [int]$info.rcMonitor.Left
        y = [int]$info.rcMonitor.Top
        w = [int]($info.rcMonitor.Right - $info.rcMonitor.Left)
        h = [int]($info.rcMonitor.Bottom - $info.rcMonitor.Top)
        scale = [double]($dpi / 96.0)
    }
}

# ---- Capture -----------------------------------------------------------
function Invoke-Capture([int]$x, [int]$y, [string]$out) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $m = Get-MonitorAt $x $y
    $bmp = New-Object System.Drawing.Bitmap($m.w, $m.h, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    try {
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        try {
            $g.CopyFromScreen($m.x, $m.y, 0, 0, (New-Object System.Drawing.Size($m.w, $m.h)), [System.Drawing.CopyPixelOperation]::SourceCopy)
        } finally { $g.Dispose() }
        $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Bmp)
    } finally { $bmp.Dispose() }
    return @{ x = $m.x; y = $m.y; w = $m.w; h = $m.h; scale = $m.scale; ms = $sw.ElapsedMilliseconds }
}

function Invoke-Crop([string]$src, [int]$x, [int]$y, [int]$w, [int]$h, [string]$out) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $img = [System.Drawing.Image]::FromFile($src)
    try {
        $x = [Math]::Max(0, $x)
        $y = [Math]::Max(0, $y)
        $w = [Math]::Min($w, $img.Width - $x)
        $h = [Math]::Min($h, $img.Height - $y)
        if ($w -le 0 -or $h -le 0) { throw 'Empty selection' }
        $dst = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
        try {
            $g = [System.Drawing.Graphics]::FromImage($dst)
            try {
                $g.DrawImage($img, (New-Object System.Drawing.Rectangle(0, 0, $w, $h)), (New-Object System.Drawing.Rectangle($x, $y, $w, $h)), [System.Drawing.GraphicsUnit]::Pixel)
            } finally { $g.Dispose() }
            $dst.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
        } finally { $dst.Dispose() }
    } finally { $img.Dispose() }
    return @{ w = $w; h = $h; ms = $sw.ElapsedMilliseconds }
}

# ---- OCR ---------------------------------------------------------------
$script:OcrEngines = @{}

function Get-OcrEngine([string]$lang) {
    $key = if ($lang) { $lang } else { 'auto' }
    if ($script:OcrEngines.ContainsKey($key)) { return $script:OcrEngines[$key] }
    $engine = $null
    if ($key -eq 'auto') {
        $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromUserProfileLanguages()
        if (-not $engine) {
            $first = $null
            foreach ($l in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) { $first = $l; break }
            if ($first) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($first) }
        }
    } else {
        $wanted = $null
        foreach ($l in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
            if ($l.LanguageTag -eq $key) { $wanted = $l; break }
        }
        if ($wanted) { $engine = [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($wanted) }
    }
    if ($engine) { $script:OcrEngines[$key] = $engine }
    return $engine
}

function Get-ScaledImage([string]$path, [double]$factor, [int]$maxDim) {
    $img = [System.Drawing.Image]::FromFile($path)
    try {
        $srcW = $img.Width
        $srcH = $img.Height
        if ($factor -le 0) { $factor = 1.0 }
        $longest = [Math]::Max($srcW, $srcH)
        if ($longest * $factor -gt $maxDim) { $factor = $maxDim / $longest }
        $w = [int][Math]::Max(1, [Math]::Round($srcW * $factor))
        $h = [int][Math]::Max(1, [Math]::Round($srcH * $factor))
        if ($w -eq $srcW -and $h -eq $srcH) {
            return @{ path = $path; temp = $null; w = $w; h = $h; scale = $factor }
        }
        # Windows OCR only accepts images up to MaxImageDimension, and small text
        # recognises better when enlarged, so resample with GDI+ into a temp file.
        $temp = [System.IO.Path]::Combine(
            [System.IO.Path]::GetDirectoryName($path),
            [System.IO.Path]::GetFileNameWithoutExtension($path) + '.ocr-' + [Guid]::NewGuid().ToString('N') + '.png')
        $dst = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
        try {
            $g = [System.Drawing.Graphics]::FromImage($dst)
            try {
                $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
                $g.DrawImage($img, (New-Object System.Drawing.Rectangle(0, 0, $w, $h)), (New-Object System.Drawing.Rectangle(0, 0, $srcW, $srcH)), [System.Drawing.GraphicsUnit]::Pixel)
            } finally { $g.Dispose() }
            $dst.Save($temp, [System.Drawing.Imaging.ImageFormat]::Png)
        } finally { $dst.Dispose() }
        return @{ path = $temp; temp = $temp; w = $w; h = $h; scale = $factor }
    } finally { $img.Dispose() }
}

function Invoke-Ocr([string]$path, [string]$lang, [double]$scale) {
    $sw = [System.Diagnostics.Stopwatch]::StartNew()
    $engine = Get-OcrEngine $lang
    if (-not $engine) { throw ("No Windows OCR engine for language '" + $lang + "'. Install the matching Windows language pack.") }
    if (-not (Test-Path -LiteralPath $path)) { throw ("Image not found: " + $path) }

    $scaled = Get-ScaledImage $path $scale ([int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension)
    try {
        $file = Await ([Windows.Storage.StorageFile]::GetFileFromPathAsync($scaled.path)) ([Windows.Storage.StorageFile])
        $stream = Await ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
        try {
            $decoder = Await ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
            $bitmap = Await ($decoder.GetSoftwareBitmapAsync([Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied)) ([Windows.Graphics.Imaging.SoftwareBitmap])
            try {
                $result = Await ($engine.RecognizeAsync($bitmap)) ([Windows.Media.Ocr.OcrResult])
            } finally { $bitmap.Dispose() }
        } finally { $stream.Dispose() }
    } finally {
        if ($scaled.temp) { Remove-Item -LiteralPath $scaled.temp -Force -ErrorAction SilentlyContinue }
    }

    $lines = New-Object System.Collections.ArrayList
    foreach ($line in $result.Lines) {
        $x0 = [double]::MaxValue
        $y0 = [double]::MaxValue
        $x1 = 0.0
        $y1 = 0.0
        $n = 0
        foreach ($word in $line.Words) {
            $r = $word.BoundingRect
            if ($r.Width -le 0 -or $r.Height -le 0) { continue }
            if ($r.X -lt $x0) { $x0 = $r.X }
            if ($r.Y -lt $y0) { $y0 = $r.Y }
            if ($r.X + $r.Width -gt $x1) { $x1 = $r.X + $r.Width }
            if ($r.Y + $r.Height -gt $y1) { $y1 = $r.Y + $r.Height }
            $n++
        }
        $rect = $null
        if ($n -gt 0) {
            $rect = @{
                x = [int][Math]::Floor($x0)
                y = [int][Math]::Floor($y0)
                w = [int][Math]::Ceiling($x1 - $x0)
                h = [int][Math]::Ceiling($y1 - $y0)
            }
        }
        [void]$lines.Add(@{ text = [string]$line.Text; rect = $rect })
    }

    return @{
        text = [string]$result.Text
        lines = $lines
        lang = [string]$engine.RecognizerLanguage.LanguageTag
        width = $scaled.w
        height = $scaled.h
        scale = $scaled.scale
        ms = $sw.ElapsedMilliseconds
    }
}

function Get-OcrLanguages {
    $list = New-Object System.Collections.ArrayList
    foreach ($l in [Windows.Media.Ocr.OcrEngine]::AvailableRecognizerLanguages) {
        [void]$list.Add(@{ tag = [string]$l.LanguageTag; name = [string]$l.DisplayName })
    }
    return ,$list
}

function Invoke-Resize([string]$src, [int]$maxDim, [string]$out) {
    $img = [System.Drawing.Image]::FromFile($src)
    try {
        $longest = [Math]::Max($img.Width, $img.Height)
        $factor = if ($maxDim -gt 0 -and $longest -gt $maxDim) { $maxDim / [double]$longest } else { 1.0 }
        $w = [int][Math]::Max(1, [Math]::Round($img.Width * $factor))
        $h = [int][Math]::Max(1, [Math]::Round($img.Height * $factor))
        $dst = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
        try {
            $g = [System.Drawing.Graphics]::FromImage($dst)
            try {
                $g.InterpolationMode = [System.Drawing.Drawing2D.InterpolationMode]::HighQualityBicubic
                $g.PixelOffsetMode = [System.Drawing.Drawing2D.PixelOffsetMode]::HighQuality
                $g.DrawImage($img, (New-Object System.Drawing.Rectangle(0, 0, $w, $h)), (New-Object System.Drawing.Rectangle(0, 0, $img.Width, $img.Height)), [System.Drawing.GraphicsUnit]::Pixel)
            } finally { $g.Dispose() }
            $dst.Save($out, [System.Drawing.Imaging.ImageFormat]::Png)
        } finally { $dst.Dispose() }
    } finally { $img.Dispose() }
    return @{ w = $w; h = $h }
}

function Get-FontFamilies {
    $names = New-Object System.Collections.ArrayList
    foreach ($f in [System.Drawing.FontFamily]::Families) { [void]$names.Add([string]$f.Name) }
    return ,@($names | Sort-Object)
}

function Invoke-RegionCapture([int]$x, [int]$y, [int]$w, [int]$h, [string]$out) {
    $bmp = New-Object System.Drawing.Bitmap($w, $h, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
    try {
        $g = [System.Drawing.Graphics]::FromImage($bmp)
        try { $g.CopyFromScreen($x, $y, 0, 0, (New-Object System.Drawing.Size($w, $h)), [System.Drawing.CopyPixelOperation]::SourceCopy) }
        finally { $g.Dispose() }
        $bmp.Save($out, [System.Drawing.Imaging.ImageFormat]::Bmp)
    } finally { $bmp.Dispose() }
}

# Real mouse drag: press at (x0, y0), move to (x1, y1) in steps, release. After every
# step the screen region where the window is expected is captured as frame-NNN.bmp.
function Get-FrameOrigin([IntPtr]$hwnd) {
    $e = New-Object SwNative+RECT
    if ([SwNative]::DwmGetWindowAttribute($hwnd, 9, [ref]$e, [System.Runtime.InteropServices.Marshal]::SizeOf($e)) -eq 0) {
        return @([int]$e.Left, [int]$e.Top)
    }
    $r = New-Object SwNative+RECT
    [SwNative]::GetWindowRect($hwnd, [ref]$r) | Out-Null
    return @([int]$r.Left, [int]$r.Top)
}

# Real mouse drag: press at (x0, y0), move to (x1, y1) in steps, release. After every
# step the window's own visible frame is located and that screen region is captured as
# frame-NNN.bmp (the window does not follow the cursor 1:1 from the first pixel: Windows
# swallows the movement below its drag threshold).
function Invoke-Drag([int]$x0, [int]$y0, [int]$x1, [int]$y1, [int]$steps, [int]$delayMs, [string]$hwndHex, [int]$w, [int]$h, [string]$outDir, [int]$pad) {
    New-Item -ItemType Directory -Force -Path $outDir | Out-Null
    $hwnd = [IntPtr]::new([Convert]::ToInt64($hwndHex, 16))
    [SwNative]::SetCursorPos($x0, $y0) | Out-Null
    Start-Sleep -Milliseconds 250
    [SwNative]::mouse_event(0x0002, 0, 0, 0, [UIntPtr]::Zero)   # LEFTDOWN
    try {
        Start-Sleep -Milliseconds 150
        for ($i = 1; $i -le $steps; $i++) {
            $t = $i / [double]$steps
            $cx = [int][Math]::Round($x0 + ($x1 - $x0) * $t)
            $cy = [int][Math]::Round($y0 + ($y1 - $y0) * $t)
            [SwNative]::SetCursorPos($cx, $cy) | Out-Null
            Start-Sleep -Milliseconds $delayMs
            $file = [System.IO.Path]::Combine($outDir, ('frame-{0:d3}.bmp' -f $i))
            $origin = Get-FrameOrigin $hwnd
            Invoke-RegionCapture ($origin[0] - $pad) ($origin[1] - $pad) ($w + 2 * $pad) ($h + 2 * $pad) $file
        }
    } finally {
        [SwNative]::mouse_event(0x0004, 0, 0, 0, [UIntPtr]::Zero)   # LEFTUP
    }
    Start-Sleep -Milliseconds 200
    return @{ frames = $steps; outDir = $outDir }
}

function Get-ForegroundRect {
    $hwnd = [SwNative]::GetForegroundWindow()
    $r = New-Object SwNative+RECT
    [SwNative]::GetWindowRect($hwnd, [ref]$r) | Out-Null
    return @{ x = [int]$r.Left; y = [int]$r.Top; w = [int]($r.Right - $r.Left); h = [int]($r.Bottom - $r.Top); iconic = [bool][SwNative]::IsIconic($hwnd) }
}

function Get-Cursor {
    $pt = New-Object SwNative+POINT
    [SwNative]::GetCursorPos([ref]$pt) | Out-Null
    return @{ x = [int]$pt.X; y = [int]$pt.Y }
}

# ---- Main loop ---------------------------------------------------------
$stdin = [Console]::In
while ($true) {
    $line = $stdin.ReadLine()
    if ($null -eq $line) { break }
    $line = $line.Trim()
    if ($line.Length -eq 0) { continue }

    $id = $null
    $resp = $null
    try {
        $req = $line | ConvertFrom-Json
        $id = $req.id
        $cmd = [string]$req.cmd
        switch ($cmd) {
            'ping' {
                $engine = Get-OcrEngine 'auto'
                $resp = @{
                    id = $id
                    ok = $true
                    ps = $PSVersionTable.PSVersion.ToString()
                    win = [System.Environment]::OSVersion.Version.ToString()
                    ocr = [bool]$engine
                    maxDim = [int][Windows.Media.Ocr.OcrEngine]::MaxImageDimension
                }
            }
            'languages' {
                $resp = @{ id = $id; ok = $true; languages = (Get-OcrLanguages) }
            }
            'fonts' {
                $resp = @{ id = $id; ok = $true; fonts = (Get-FontFamilies) }
            }
            'resize' {
                $r = Invoke-Resize ([string]$req.src) ([int]$req.maxDim) ([string]$req.out)
                $resp = @{ id = $id; ok = $true; w = $r.w; h = $r.h }
            }
            'region' {
                Invoke-RegionCapture ([int]$req.x) ([int]$req.y) ([int]$req.w) ([int]$req.h) ([string]$req.out)
                $resp = @{ id = $id; ok = $true }
            }
            'cursor' {
                if ($null -ne $req.x) { [SwNative]::SetCursorPos([int]$req.x, [int]$req.y) | Out-Null }
                $c = Get-Cursor
                $resp = @{ id = $id; ok = $true; x = $c.x; y = $c.y }
            }
            'foreground' {
                $f = Get-ForegroundRect
                $resp = @{ id = $id; ok = $true; x = $f.x; y = $f.y; w = $f.w; h = $f.h; iconic = $f.iconic }
            }
            'setting' {
                $v = $null
                try { $v = (Get-ItemProperty 'HKCU:\Control Panel\Desktop' -Name DragFullWindows -ErrorAction Stop).DragFullWindows } catch { $v = $null }
                $resp = @{ id = $id; ok = $true; dragFullWindows = $v }
            }
            'diff' {
                $step = 2; $threshold = 36; $ax = 0; $ay = 0; $bx = 0; $by = 0; $rw = 100000; $rh = 100000
                if ($null -ne $req.step) { $step = [int]$req.step }
                if ($null -ne $req.threshold) { $threshold = [int]$req.threshold }
                if ($null -ne $req.rect) { $ax = [int]$req.rect.x; $ay = [int]$req.rect.y; $rw = [int]$req.rect.w; $rh = [int]$req.rect.h }
                if ($null -ne $req.aOffset) { $ax = [int]$req.aOffset.x; $ay = [int]$req.aOffset.y }
                if ($null -ne $req.bOffset) { $bx = [int]$req.bOffset.x; $by = [int]$req.bOffset.y }
                $d = [SwImage]::DiffFraction([string]$req.a, [string]$req.b, $ax, $ay, $bx, $by, $rw, $rh, $step, $threshold)
                $resp = @{ id = $id; ok = $true; diff = [double]$d }
            }
            'diffbox' {
                $step = 2; $threshold = 36; $ax = 0; $ay = 0; $bx = 0; $by = 0; $rw = 100000; $rh = 100000
                if ($null -ne $req.step) { $step = [int]$req.step }
                if ($null -ne $req.threshold) { $threshold = [int]$req.threshold }
                if ($null -ne $req.rect) { $ax = [int]$req.rect.x; $ay = [int]$req.rect.y; $rw = [int]$req.rect.w; $rh = [int]$req.rect.h }
                if ($null -ne $req.aOffset) { $ax = [int]$req.aOffset.x; $ay = [int]$req.aOffset.y }
                if ($null -ne $req.bOffset) { $bx = [int]$req.bOffset.x; $by = [int]$req.bOffset.y }
                $box = [SwImage]::DiffBox([string]$req.a, [string]$req.b, $ax, $ay, $bx, $by, $rw, $rh, $step, $threshold)
                if ($null -eq $box) { $resp = @{ id = $id; ok = $true; box = $null } }
                else { $resp = @{ id = $id; ok = $true; box = @{ x = $box[0]; y = $box[1]; w = ($box[2] - $box[0] + 1); h = ($box[3] - $box[1] + 1) } } }
            }
            'winrect' {
                $hwnd = [IntPtr]::new([Convert]::ToInt64([string]$req.hwnd, 16))
                $r = New-Object SwNative+RECT
                [SwNative]::GetWindowRect($hwnd, [ref]$r) | Out-Null
                $e = New-Object SwNative+RECT
                $hr = [SwNative]::DwmGetWindowAttribute($hwnd, 9, [ref]$e, [System.Runtime.InteropServices.Marshal]::SizeOf($e))
                $resp = @{
                    id = $id
                    ok = $true
                    window = @{ x = [int]$r.Left; y = [int]$r.Top; w = [int]($r.Right - $r.Left); h = [int]($r.Bottom - $r.Top) }
                    frame = @{ x = [int]$e.Left; y = [int]$e.Top; w = [int]($e.Right - $e.Left); h = [int]($e.Bottom - $e.Top); hr = [int]$hr }
                }
            }
            'windowat' {
                $pt = New-Object SwNative+POINT
                $pt.X = [int]$req.x
                $pt.Y = [int]$req.y
                $hwnd = [SwNative]::WindowFromPoint($pt)
                $r = New-Object SwNative+RECT
                [SwNative]::GetWindowRect($hwnd, [ref]$r) | Out-Null
                $sb = New-Object System.Text.StringBuilder 256
                [SwNative]::GetClassName($hwnd, $sb, 256) | Out-Null
                $rootHwnd = [SwNative]::GetAncestor($hwnd, 2)
                $rr = New-Object SwNative+RECT
                [SwNative]::GetWindowRect($rootHwnd, [ref]$rr) | Out-Null
                $resp = @{
                    id = $id
                    ok = $true
                    x = [int]$r.Left; y = [int]$r.Top; w = [int]($r.Right - $r.Left); h = [int]($r.Bottom - $r.Top)
                    class = [string]$sb.ToString()
                    root = [string]$rootHwnd.ToInt64().ToString('x')
                    rootRect = @{ x = [int]$rr.Left; y = [int]$rr.Top; w = [int]($rr.Right - $rr.Left); h = [int]($rr.Bottom - $rr.Top) }
                }
            }
            'movewin' {
                $hwnd = [IntPtr]::new([Convert]::ToInt64([string]$req.hwnd, 16))
                $flags = 0x0001 -bor 0x0004 -bor 0x0010   # SWP_NOSIZE | SWP_NOZORDER | SWP_NOACTIVATE
                [SwNative]::SetWindowPos($hwnd, [IntPtr]::Zero, [int]$req.x, [int]$req.y, 0, 0, $flags) | Out-Null
                $resp = @{ id = $id; ok = $true }
            }
            'drag' {
                $pad = 0
                if ($null -ne $req.pad) { $pad = [int]$req.pad }
                $r = Invoke-Drag ([int]$req.x0) ([int]$req.y0) ([int]$req.x1) ([int]$req.y1) ([int]$req.steps) ([int]$req.delayMs) ([string]$req.hwnd) ([int]$req.w) ([int]$req.h) ([string]$req.outDir) $pad
                $resp = @{ id = $id; ok = $true; frames = $r.frames }
            }
            'capture' {
                $r = Invoke-Capture ([int]$req.x) ([int]$req.y) ([string]$req.out)
                $resp = @{ id = $id; ok = $true; x = $r.x; y = $r.y; w = $r.w; h = $r.h; scale = $r.scale; ms = $r.ms }
            }
            'crop' {
                $r = Invoke-Crop ([string]$req.src) ([int]$req.x) ([int]$req.y) ([int]$req.w) ([int]$req.h) ([string]$req.out)
                $resp = @{ id = $id; ok = $true; w = $r.w; h = $r.h; ms = $r.ms }
            }
            'ocr' {
                $scale = 1.0
                if ($null -ne $req.scale) { $scale = [double]$req.scale }
                $r = Invoke-Ocr ([string]$req.path) ([string]$req.lang) $scale
                $resp = @{ id = $id; ok = $true; text = $r.text; lines = $r.lines; lang = $r.lang; width = $r.width; height = $r.height; scale = $r.scale; ms = $r.ms }
            }
            'quit' {
                $resp = @{ id = $id; ok = $true }
            }
            default {
                throw ("Unknown command: " + $cmd)
            }
        }
    } catch {
        $ex = $_.Exception
        while ($ex.InnerException) { $ex = $ex.InnerException }
        $resp = @{ id = $id; ok = $false; error = [string]$ex.Message }
    }

    [Console]::Out.WriteLine(($resp | ConvertTo-Json -Depth 6 -Compress))
    [Console]::Out.Flush()
    if ($resp.ok -and $null -ne $id -and $req.cmd -eq 'quit') { break }
}
