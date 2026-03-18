/**
 * 游戏音频管理器
 * 使用 Web Audio API 实时合成音效，无需外部音频资源文件。
 */
const AudioManager = (function () {
  let audioCtx = null;
  let masterGain = null;
  let isInitialized = false;

  /**
   * 初始化音频上下文
   * 注意：必须由用户交互（如点击按钮）触发才能在浏览器中解锁音频。
   */
  function init() {
    if (isInitialized) return;
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      masterGain = audioCtx.createGain();
      masterGain.connect(audioCtx.destination);
      masterGain.gain.value = 0.3; // 默认全局音量
      isInitialized = true;
      console.log('Audio system initialized.');
    } catch (e) {
      console.error('Web Audio API is not supported in this browser.', e);
    }
  }

  /**
   * 通用播放辅助函数
   */
  function createOscillator(type, freq, startTime, duration, gainValue = 0.5) {
    if (!isInitialized) return null;
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();

    osc.type = type;
    osc.frequency.setValueAtTime(freq, startTime);

    gain.gain.setValueAtTime(gainValue, startTime);
    gain.gain.exponentialRampToValueAtTime(0.01, startTime + duration);

    osc.connect(gain);
    gain.connect(masterGain);

    return { osc, gain };
  }

  const effects = {
    // 钻头：持续的低频嗡嗡声
    drill: () => {
      if (!isInitialized) return;
      const { osc, gain } = createOscillator('sawtooth', 60, audioCtx.currentTime, 0.1, 0.1);
      if (!osc) return;
      osc.frequency.exponentialRampToValueAtTime(40, audioCtx.currentTime + 0.1);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.1);
    },

    // 破碎：白噪音模拟碎裂感
    break: () => {
      if (!isInitialized) return;
      const bufferSize = audioCtx.sampleRate * 0.1;
      const buffer = audioCtx.createBuffer(1, bufferSize, audioCtx.sampleRate);
      const data = buffer.getChannelData(0);
      for (let i = 0; i < bufferSize; i++) {
        data[i] = Math.random() * 2 - 1;
      }

      const noise = audioCtx.createBufferSource();
      noise.buffer = buffer;

      const filter = audioCtx.createBiquadFilter();
      filter.type = 'lowpass';
      filter.frequency.setValueAtTime(1000, audioCtx.currentTime);
      filter.frequency.exponentialRampToValueAtTime(100, audioCtx.currentTime + 0.1);

      const gain = audioCtx.createGain();
      gain.gain.setValueAtTime(0.2, audioCtx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, audioCtx.currentTime + 0.1);

      noise.connect(filter);
      filter.connect(gain);
      gain.connect(masterGain);

      noise.start();
      noise.stop(audioCtx.currentTime + 0.1);
    },

    // 拾取：清脆的上升叮当声
    pickup: () => {
      if (!isInitialized) return;
      const { osc, gain } = createOscillator('sine', 880, audioCtx.currentTime, 0.2, 0.3);
      if (!osc) return;
      osc.frequency.exponentialRampToValueAtTime(1760, audioCtx.currentTime + 0.1);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.2);
    },

    // 受击：低沉的撞击声
    hit: () => {
      if (!isInitialized) return;
      const { osc, gain } = createOscillator('sine', 150, audioCtx.currentTime, 0.3, 0.5);
      if (!osc) return;
      osc.frequency.exponentialRampToValueAtTime(40, audioCtx.currentTime + 0.3);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.3);
    },

    // 护盾碎裂：金属感高音
    shield_break: () => {
      if (!isInitialized) return;
      const { osc, gain } = createOscillator('square', 1200, audioCtx.currentTime, 0.4, 0.2);
      if (!osc) return;
      osc.frequency.exponentialRampToValueAtTime(200, audioCtx.currentTime + 0.4);
      osc.start();
      osc.stop(audioCtx.currentTime + 0.4);
    },

    // 游戏结束：低速下潜
    game_over: () => {
      if (!isInitialized) return;
      const { osc, gain } = createOscillator('sine', 100, audioCtx.currentTime, 1.0, 0.5);
      if (!osc) return;
      osc.frequency.exponentialRampToValueAtTime(10, audioCtx.currentTime + 1.0);
      osc.start();
      osc.stop(audioCtx.currentTime + 1.0);
    }
  };

  return {
    init,
    play: (name) => {
      if (effects[name]) {
        if (audioCtx && audioCtx.state === 'suspended') {
          audioCtx.resume();
        }
        effects[name]();
      }
    }
  };
})();
