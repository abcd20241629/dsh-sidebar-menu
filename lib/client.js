/**
 * 左侧栏菜单（纯显示层）。
 *
 * 宿主把每个插件注册进 `sidebar.panellist` 的入口渲染成侧栏 `<nav>` 里的一个按钮，
 * 插件越多侧栏越长。这个模块只做显示上的折叠：
 *   1. 自己注册一个「菜单」按钮（注册渠道与其他插件完全相同，不拦截、不改写别人的注册）；
 *   2. 用结构性 CSS 把同一列里其余入口藏起来（不点名任何插件，后来注册的同样被收进去）；
 *   3. 点「菜单」后在它右侧展开浮层，浮层里的每一项是侧栏里对应按钮的镜像——
 *      图标、名字、选中态都来自宿主已经渲染好的那一行，点击转发给原按钮，
 *      所以打开面板走的仍是各插件自己的点击处理。
 * 卸载本插件即恢复原样。
 */
window.__ModuleLoader__.load({
  id: 'dsh-sidebar-menu',
  factory(require) {
    const React = require('react');
    const ReactDOM = require('react-dom');

    const ROW_ID = 'sidebar-menu';
    /** 宿主侧栏按钮的类名（dsh-client-ui-sidebar 的 CSS module 导出，升级后若改名需同步）。 */
    const ROW_CLASS = 'hHd-Xa_panelRow';
    const ACTIVE_CLASS = 'hHd-Xa_panelActive';
    const GLYPH_CLASS = 'hHd-Xa_panelGlyph';
    const TITLE_CLASS = 'hHd-Xa_panelTitle';

    const FLYOUT_WIDTH = 232;

    //#region 样式
    const STYLE_ID = 'dsh-sidebar-menu/fold.css';
    const CSS = [
      /* 折叠只在侧栏展开时生效：窄轨模式下宿主自己把整列藏掉，不插手。
         「菜单」自己也在这一列里，用 data 属性排除，后来注册的入口同样被收进去。 */
      /* 宿主会在注册的组件外再包一层按钮，标记落在内层，所以按「不含标记」来排除。 */
      `nav[aria-label="全局面板"] > button.${ROW_CLASS}:not(:has([data-dsh-sidebar-menu])),nav[aria-label="Global panels"] > button.${ROW_CLASS}:not(:has([data-dsh-sidebar-menu])){display:none !important}`,
      /* 浮层是盖在内容上的一层，必须有自己的实底：侧栏表面色在这台机器上是透明的
         （壁纸要透出来），跟着它走会和底下的文字叠在一起。 */
      '.dshsm-flyout{position:fixed;z-index:60;box-sizing:border-box;width:' + FLYOUT_WIDTH + 'px;max-height:min(70vh,640px);overflow:auto;',
      'padding:6px;border-radius:var(--dsw-radius-lg,12px);',
      'background:light-dark(#ffffff,#1c1c1e);',
      'background:light-dark(#fffffff5,#1c1c1ef2);',
      '@supports not (background:light-dark(#fff,#000)){.dshsm-flyout{background:#1c1c1ef2}}',
      '-webkit-backdrop-filter:blur(28px) saturate(140%);backdrop-filter:blur(28px) saturate(140%);',
      'color:var(--dsw-alias-label-primary,#1d1d1f);',
      'border:1px solid var(--dsw-alias-border-l1,#0000001f);',
      'box-shadow:0 12px 36px #0000003d;',
      'font-size:14px;line-height:22px}',
      '.dshsm-item{box-sizing:border-box;width:100%;min-height:36px;margin:0;padding:7px 8px;',
      'display:flex;align-items:center;gap:8px;border:none;border-radius:var(--dsw-radius-md,8px);',
      'background:transparent;color:inherit;font:inherit;text-align:left;cursor:pointer}',
      '.dshsm-item:hover{background:var(--dsw-alias-interactive-bg-hover,#0000000d)}',
      '.dshsm-item[aria-current="page"]{background:var(--dsw-alias-interactive-bg-hover,#0000000d);font-weight:600}',
      '.dshsm-glyph{flex:none;width:18px;height:18px;display:inline-flex;align-items:center;justify-content:center}',
      '.dshsm-glyph svg{width:16px;height:16px}',
      '.dshsm-title{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}',
      '.dshsm-empty{margin:0;padding:10px 8px;color:var(--dsw-alias-label-secondary,#6e6e73);font-size:13px}',
      '@media (prefers-reduced-motion: no-preference){.dshsm-flyout{animation:dshsm-in 140ms cubic-bezier(.2,.7,.3,1)}}',
      '@keyframes dshsm-in{from{opacity:0;transform:translateX(-6px)}to{opacity:1;transform:none}}',
    ].join('');

    function installStyle() {
      if (typeof document === 'undefined') return () => {};
      if (document.querySelector('style[data-plugin-css=' + JSON.stringify(STYLE_ID) + ']') !== null) return () => {};
      const tag = document.createElement('style');
      tag.dataset.plugin = 'dsh-sidebar-menu';
      tag.dataset.pluginCss = STYLE_ID;
      tag.textContent = CSS;
      document.head.appendChild(tag);
      return () => tag.remove();
    }
    //#endregion

    /** 侧栏里被折叠的那些入口按钮（不含「菜单」自己）。 */
    function foldedRows() {
      const nav = document.querySelector('nav[aria-label="全局面板"], nav[aria-label="Global panels"]');
      if (!nav) return [];
      return [...nav.querySelectorAll(':scope > button.' + ROW_CLASS)].filter((button) => !button.querySelector('[data-dsh-sidebar-menu]'));
    }

    /**
     * 打开一个入口。宿主的 PanelRow 把 selectPanel 收在 props 里，合成 click() 到不了它的
     * 处理函数，所以沿着 fiber 找到 PanelRow，直接调它的 selectPanel。
     */
    function openRow(row) {
      const fiberKey = Object.keys(row).find((key) => key.startsWith('__reactFiber'));
      let fiber = row[fiberKey];
      for (let i = 0; i < 8 && fiber; i += 1, fiber = fiber.return) {
        const props = fiber.memoizedProps;
        if (props && typeof props.selectPanel === 'function' && typeof props.id === 'string') {
          props.selectPanel(props.id);
          return;
        }
      }
      row.click();
    }

    /** 把宿主渲染好的图标搬进浮层项，颜色跟随当前文字色。 */
    function glyphNode(row) {
      const source = row.querySelector('.' + GLYPH_CLASS);
      if (!source) return null;
      const clone = source.cloneNode(true);
      clone.querySelectorAll('[class],[style]').forEach((node) => {
        node.removeAttribute('class');
        node.removeAttribute('style');
      });
      clone.removeAttribute('class');
      return React.createElement('span', {
        className: 'dshsm-glyph',
        'aria-hidden': 'true',
        ref: (holder) => {
          if (holder && holder.firstChild !== clone) holder.replaceChildren(clone);
        },
      });
    }

    function rowLabel(row) {
      return row.querySelector('.' + TITLE_CLASS)?.textContent
        || row.getAttribute('aria-label')
        || '';
    }

    /** 展开的入口列表：每项点击都转发给侧栏里的原按钮。 */
    function Flyout({ rows, top, left, onPick }) {
      const ref = React.useRef(null);
      // 向下放不下时翻到上方，顶到上沿时再贴回视口内。
      const [placed, setPlaced] = React.useState(null);
      React.useLayoutEffect(() => {
        const box = ref.current?.getBoundingClientRect();
        if (!box) return;
        if (box.bottom > window.innerHeight - 8) setPlaced({ bottom: 8, left });
        else if (box.top < 8) setPlaced({ top: 8, left });
      }, [rows, top, left]);
      return React.createElement('div', {
        ref,
        className: 'dshsm-flyout',
        role: 'menu',
        'aria-label': '功能入口',
        style: placed ?? { top, left },
      }, rows.length === 0
        ? React.createElement('p', { className: 'dshsm-empty' }, '没有可展开的入口')
        : rows.map((row) => React.createElement('button', {
          key: rowLabel(row),
          type: 'button',
          role: 'menuitem',
          className: 'dshsm-item',
          'aria-current': row.classList.contains(ACTIVE_CLASS) ? 'page' : undefined,
          onClick: () => onPick(row),
        }, glyphNode(row), React.createElement('span', { className: 'dshsm-title' }, rowLabel(row)))));
    }

    /** 「菜单」按钮：侧栏里唯一常驻的功能入口。 */
    function MenuRow({ wide }) {
      const [open, setOpen] = React.useState(false);
      const [anchor, setAnchor] = React.useState(null);
      const [rows, setRows] = React.useState([]);
      const buttonRef = React.useRef(null);
      const openRef = React.useRef(false);
      openRef.current = open;

      const close = React.useCallback(() => setOpen(false), []);

      // 宿主在组件外又包了一层按钮，点击落在那层上、传不到这里，所以在外层接管。
      React.useEffect(() => {
        const outer = buttonRef.current?.closest('nav > button');
        if (!outer || outer === buttonRef.current) return undefined;
        // 宿主外层按钮的 onClick 会用注册 id 调 selectPanel；「菜单」没有对应面板，
        // 那次调用直接抛错。所以在 pointerdown 就把浮层打开，并拦住后续的 click。
        const stop = (event) => event.stopPropagation();
        const onPointerDown = (event) => {
          if (event.button !== 0) return;
          event.stopPropagation();
          toggle();
        };
        outer.addEventListener('pointerdown', onPointerDown);
        outer.addEventListener('click', stop);
        return () => {
          outer.removeEventListener('pointerdown', onPointerDown);
          outer.removeEventListener('click', stop);
        };
      }, []);

      const toggle = () => {
        if (openRef.current) {
          close();
          return;
        }
        // 宿主在组件外又包了一层按钮，定位以那层可见按钮为准。
        const rect = (buttonRef.current?.closest('nav > button') ?? buttonRef.current)?.getBoundingClientRect();
        if (!rect || rect.height === 0) return;
        setRows(foldedRows());
        // 浮层默认向下展开；下方放不下时再翻到按钮上方。
        setAnchor({ top: rect.top, left: rect.right + 8 });
        setOpen(true);
      };

      // 点浮层与按钮之外、或按 Esc，收回。
      // 会话区是 iframe，里面的点击到不了父文档，所以同时看「窗口失焦」——
      // 点击进了 iframe 时窗口会 blur，借这个信号收回。
      React.useEffect(() => {
        if (!open) return undefined;
        const onPointer = (event) => {
          const target = event.target;
          if (target instanceof Node && buttonRef.current?.contains(target)) return;
          if (target instanceof Element && target.closest('.dshsm-flyout')) return;
          close();
        };
        const onKey = (event) => {
          if (event.key === 'Escape') close();
        };
        document.addEventListener('pointerdown', onPointer, true);
        document.addEventListener('keydown', onKey);
        window.addEventListener('blur', close);
        return () => {
          document.removeEventListener('pointerdown', onPointer, true);
          document.removeEventListener('keydown', onKey);
          window.removeEventListener('blur', close);
        };
      }, [open, close]);

      const pick = (row) => {
        close();
        openRow(row);
      };

      return React.createElement(React.Fragment, null,
        React.createElement('button', {
          ref: buttonRef,
          type: 'button',
          'data-dsh-sidebar-menu': '1',
          className: ROW_CLASS + (open ? ' ' + ACTIVE_CLASS : ''),
          'aria-label': '菜单',
          'aria-haspopup': 'menu',
          'aria-expanded': open,
          title: wide ? undefined : '菜单',
          onClick: toggle,
        }, React.createElement('span', { className: GLYPH_CLASS, 'aria-hidden': 'true' },
          React.createElement('svg', {
            viewBox: '0 0 24 24',
            width: 16,
            height: 16,
            fill: 'none',
            stroke: 'currentColor',
            strokeWidth: 1.8,
            strokeLinecap: 'round',
          },
            React.createElement('path', { d: 'M4 7h16' }),
            React.createElement('path', { d: 'M4 12h16' }),
            React.createElement('path', { d: 'M4 17h10' }))),
          wide && React.createElement('span', { className: TITLE_CLASS }, '菜单')),
        open && anchor && ReactDOM.createPortal(
          React.createElement(Flyout, { rows, top: anchor.top, left: anchor.left, onPick: pick }),
          document.body));
    }

    return {
      inject: ['slots'],
      apply(ctx) {
        ctx.effect(installStyle, 'sidebar-menu: fold style');
        ctx.slots.inject('sidebar.panellist', () => ctx.slots.register({
          name: 'sidebar.panellist',
          id: ROW_ID,
          // 比现有入口都小（plugins=0 是最小的一个），排在原来那一列的第一行。
          order: -1000,
          label: () => '菜单',
        }, MenuRow));
      },
    };
  },
});
