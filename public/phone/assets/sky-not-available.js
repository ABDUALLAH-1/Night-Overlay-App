// NightOS: shown in place of apps that have nothing behind them yet (docs: public/VENDOR.md).
import { c as openBlock, q as createBlock, h as el } from './sky-index-BTqWejI-.js';

const PAGE = 'display:flex;flex-direction:column;align-items:center;justify-content:center;gap:8px;'
  + 'width:100%;height:100%;padding:32px;text-align:center;background:#000;color:#fff;';

export default {
  render: () => (openBlock(), createBlock('section', { style: PAGE }, [
    el('strong', { style: 'font-size:20px' }, 'Not available yet'),
    el('span', { style: 'font-size:18px;opacity:.7', dir: 'rtl' }, 'لسه مش متاح'),
  ])),
};
