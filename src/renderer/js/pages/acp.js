(function () {
  'use strict';
  const SW = window.SW;
  const { h, icon } = SW;

  const PERMISSIONS = [
    { id: 'reject_once', label: '拒绝工具调用（推荐）' },
    { id: 'allow_once', label: '允许一次' },
    { id: 'allow_always', label: '始终允许' },
  ];

  SW.pages.acp = {
    render(ctx) {
      const cfg = ctx.snapshot.config;
      const form = {
        command: cfg.acp.command,
        args: cfg.acp.args,
        cwd: cfg.acp.cwd,
        permission: cfg.acp.permission,
        timeoutSec: cfg.acp.timeoutSec,
      };
      const status = h('span', { class: 'form-status' });
      const setStatus = (kind, text) => {
        status.className = 'form-status' + (kind ? ' ' + kind : '');
        status.textContent = text;
      };
      const dirty = () => ctx.setDirty(true);
      const bind = (key, parse) => (event) => {
        // SW.input passes an input event; SW.picker and SW.combobox pass the value itself.
        const raw = event && event.target ? event.target.value : event;
        form[key] = parse ? parse(raw) : raw;
        dirty();
      };

      const engine = SW.segmented(
        [{ id: 'openai', label: 'OpenAI 兼容接口' }, { id: 'acp', label: 'ACP Harness' }],
        cfg.translate.engine,
        (id) => {
          ctx.setDirty(false);
          window.sw.updateConfig({ translate: { engine: id } });
        }
      );
      const preset = SW.picker({
        options: ctx.snapshot.presets.acp.map((p) => ({ id: p.id, label: p.name })),
        value: cfg.acp.preset,
        ariaLabel: 'Harness 预设',
        onChange: (id) => {
          ctx.setDirty(false);
          window.sw.applyPreset('acp', id);
        },
      });
      const command = SW.input({ class: 'input input-mono', value: form.command, placeholder: 'dsh', oninput: bind('command') });
      const args = SW.input({ class: 'input input-mono', value: form.args, placeholder: '--profile acp', oninput: bind('args') });
      const cwd = SW.input({ class: 'input input-mono', value: form.cwd, placeholder: '留空则使用临时目录', oninput: bind('cwd') });
      const permission = SW.picker({ options: PERMISSIONS, value: form.permission, ariaLabel: '工具权限', onChange: bind('permission') });
      const timeout = SW.input({ type: 'number', min: '10', max: '1800', step: '10', value: String(form.timeoutSec), style: { width: '96px', flex: 'none' }, oninput: bind('timeoutSec', Number) });

      const test = h('button', {
        class: 'btn',
        type: 'button',
        onclick: async () => {
          test.disabled = true;
          setStatus('', '正在启动 Harness 并测试（首次启动可能较慢）…');
          try {
            const result = await window.sw.testEngine('acp', { acp: form });
            const agent = result.agent;
            setStatus('ok', '连接成功 · 协议 v' + agent.protocolVersion + ' · 图片输入：' + (agent.image ? '支持' : '不支持') + ' · 回复「' + result.reply + '」 · ' + result.latencyMs + ' ms');
          } catch (err) {
            setStatus('error', err.message);
          } finally {
            test.disabled = false;
          }
        },
      }, icon('terminal', 16), '测试连接');
      const save = h('button', {
        class: 'btn btn-primary',
        type: 'button',
        onclick: async () => {
          if (!form.command) {
            setStatus('error', '请先填写启动命令');
            return;
          }
          ctx.setDirty(true);
          try {
            await ctx.save({ acp: form });
            setStatus('ok', '已保存');
          } catch (err) {
            setStatus('error', err.message);
          } finally {
            ctx.setDirty(false);
          }
        },
      }, icon('save', 16), '保存');

      return h('div', { class: 'pane-body' },
        h('h2', { class: 'section-title', text: '翻译引擎' }),
        h('div', { class: 'form' },
          SW.field('当前引擎', engine, { text: 'OpenAI 兼容接口的配置在「引擎」页面。' })),
        h('h2', { class: 'section-title', text: 'ACP Harness' }),
        h('div', { class: 'form' },
          SW.field('Harness 预设', preset),
          SW.field('启动命令', command, { text: '通过标准输入输出与本程序通信的 ACP 服务端命令。' }),
          SW.field('命令参数', args, { text: '多个参数用空格分隔；也可以填写 JSON 数组。' }),
          SW.field('工作目录', cwd, { text: '每次翻译都会新建会话；留空则使用临时目录。' }),
          SW.field('工具权限', permission, { text: '翻译任务通常不需要工具；自动拒绝最安全。' }),
          SW.field('超时', [timeout, h('span', { class: 'field-help', text: '秒' })])),
        h('div', { class: 'form-footer' }, test, save, status));
    },
  };
})();
