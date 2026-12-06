# Generates an image with known text so that the Windows OCR path can be tested.
# ASCII only (Windows PowerShell 5.1 reads .ps1 files as ANSI without a BOM).
param([Parameter(Mandatory = $true)][string]$Out)

Add-Type -AssemblyName System.Drawing
$bmp = New-Object System.Drawing.Bitmap(900, 320, [System.Drawing.Imaging.PixelFormat]::Format24bppRgb)
$g = [System.Drawing.Graphics]::FromImage($bmp)
$g.Clear([System.Drawing.Color]::White)
$g.TextRenderingHint = [System.Drawing.Text.TextRenderingHint]::AntiAliasGridFit
$black = [System.Drawing.SolidBrush]::new([System.Drawing.Color]::Black)
$segoe = [System.Drawing.Font]::new('Segoe UI', 30, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
$consolas = [System.Drawing.Font]::new('Consolas', 22, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
$yahei = [System.Drawing.Font]::new('Microsoft YaHei', 30, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
$yaheiSmall = [System.Drawing.Font]::new('Microsoft YaHei', 22, [System.Drawing.FontStyle]::Regular, [System.Drawing.GraphicsUnit]::Pixel)
$g.DrawString('Hello ScreenWord', $segoe, $black, 40, 30)
$g.DrawString('Windows OCR test 12345', $consolas, $black, 40, 90)
$g.DrawString([string][char]0x4F60 + [char]0x597D + [char]0xFF0C + [char]0x4E16 + [char]0x754C, $yahei, $black, 40, 150)
$g.DrawString([string][char]0x5C4F + [char]0x5E55 + [char]0x53D6 + [char]0x8BCD + [char]0x7FFB + [char]0x8BD1 + [char]0x6D4B + [char]0x8BD5, $yaheiSmall, $black, 40, 220)
$g.Dispose()
$bmp.Save($Out, [System.Drawing.Imaging.ImageFormat]::Png)
$bmp.Dispose()
Write-Output $Out
