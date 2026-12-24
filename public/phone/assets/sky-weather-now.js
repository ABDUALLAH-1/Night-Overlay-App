// NightOS: the weather app. ER:LC has no weather value, so only the last weather and
// time set in the game can be shown; no forecast or temperature (docs: public/VENDOR.md).
import { c as openBlock, q as createBlock, h as el } from './sky-index-BTqWejI-.js';

const PAGE = 'display:flex;flex-direction:column;align-items:center;justify-content:center;gap:10px;'
  + 'width:100%;height:100%;padding:32px;text-align:center;background:#000;color:#fff;';

const word = (value) => (value ? String(value).charAt(0).toUpperCase() + String(value).slice(1) : 'Unknown');

export default {
  render: () => (openBlock(), createBlock('section', { style: PAGE }, [
    el('span', { style: 'opacity:.6' }, 'Weather'),
    el('strong', { style: 'font-size:34px', 'data-weather': '' }, '…'),
    el('span', { style: 'opacity:.6;margin-top:16px' }, 'Time'),
    el('strong', { style: 'font-size:24px', 'data-time': '' }, '…'),
  ])),
  mounted() {
    const root = this.$el;
    const id = `weather-${Date.now()}`;
    const show = (data) => {
      root.querySelector('[data-weather]').textContent = word(data?.weather);
      root.querySelector('[data-time]').textContent = word(data?.time);
    };
    this.onReply = (event) => {
      if (event.source !== window.parent || event.data?.type !== 'NUI_RESPONSE' || event.data.id !== id) return;
      show(event.data.response?.success ? event.data.response.data : null);
    };
    this.ask = () => window.parent.postMessage({ type: 'NUI_CALL', endpoint: 'weather:now', data: {}, id }, window.location.origin);
    window.addEventListener('message', this.onReply);
    this.ask();
    this.timer = window.setInterval(this.ask, 30000);
  },
  unmounted() {
    window.clearInterval(this.timer);
    window.removeEventListener('message', this.onReply);
  },
};
