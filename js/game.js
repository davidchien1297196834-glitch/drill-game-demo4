/**
 * 钻地大冒险 - 主游戏逻辑
 * 200层/关，左右下钻碎，重力下落，材质收集通关
 * 新增：物理惯性移动、像素风钻机角色、HP/耐久度、特殊材质、道具系统
 */
(function () {
  /* ═══════════════ 常量 ═══════════════ */
  const BLOCK_SIZE = 24;
  const COLS = 12;
  const ROWS_VISIBLE = 22;
  const LAYERS_PER_LEVEL = 220; // 200 + 20 dirt
  const LEVEL_TIME_SECONDS = 60;
  const REWARD_DROP_RATE = 0.01; // 奖励道具爆率（任意方块被钻碎）
  const GRAVITY = 520;
  const DRILL_COOLDOWN = 0.12;
  const PLAYER_WIDTH = 20; // 宽度从 22 缩减到 20，左右各增加 1px 容错空间
  const PLAYER_HEIGHT = 30;

  // 物理惯性参数（像素/帧）
  const BASE_MAX_SPEED = 5;    // 从 6 调低到 5
  const BASE_ACCEL = 0.12;      // 从 0.15 调低到 0.12
  const BASE_DECEL = 0.06;      // 从 0.08 调低到 0.06
  const WALL_BOUNCE_PX = 2;

  // 耐久消耗帧频（每秒扣1点时的间隔）
  const DURA_DRAIN_INTERVAL = 1;  // 秒
  const CRUSH_HP_DAMAGE = 20;

  let canvas, ctx;
  let screenShake = 0; // 控制相机震动的幅度和时间（秒）
  let gameTime = 0;    // 游戏运行的累计时间（秒），用于控制动画和特效

  /**
   * 游戏全局状态对象
   * 包含当前关卡进度、玩家信息、地图数据、动画等所有核心状态
   */
  let gameState = {
    level: 1,                 // 当前关卡数
    layers: [],               // 地图数据，这是一个二维数组，存储每一层每一列的方块数据
    fallingBlocks: [],        // 正在自由下落的方块列表（用于实现重力掉落效果）
    player: null,             // 玩家对象
    particles: null,          // 粒子系统管理器
    cameraY: 0,               // 摄像机在 Y 轴上的偏移量，用于控制视图随玩家滚动
    collected: {},            // 当前关卡已收集的各种材质的数量总计
    goals: {},                // 当前关卡的通关目标（每种材质需要达到的数量）
    keys: {},                 // 记录按键状态（哪些按键正被按下）
    drillCooldown: 0,         // 钻头使用的冷却倒计时（秒），防止连续按键滥用
    started: false,           // 游戏是否已开始（隐藏起始界面）
    won: false,               // 当前关卡是否已胜利通关
    dead: false,              // 玩家是否已阵亡（用于触发失败界面）
    levelConfig: null,        // 当前关卡的难度配置数据（权重和目标）
    duraTimer: 0,             // 耐久度自然消耗的计时器（秒）
    warningZones: [],         // 特殊材质靠近时提前警示的闪烁区域（目前已改用HUD文字提示）
    levelTimeLeft: LEVEL_TIME_SECONDS, // 每关剩余时间（秒）
    levelObjective: null,     // 每关目标
    rewardsCollected: 0,      // 本关已收集奖励道具数量
    props: { shield: 0, speed: 0, revive: 0 }, // 库存道具
    showRewardPopup: false,   // 是否显示泥土层时间奖励提示
    popupTimer: 0,            // 提示弹窗动画计时器
    levelCompleted: false,    // 是否显示通关弹窗
  };

  /* ═══════════════ 初始化 ═══════════════ */
  function init() {
    canvas = document.getElementById('game-canvas');
    ctx = canvas.getContext('2d');
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);

    MATERIALS.forEach(m => {
      gameState.collected[m.id] = 0;
    });

    gameState.particles = new ParticleSystem();
    loadLevel(1);
    setupInput();
    setupUI();
    requestAnimationFrame(gameLoop);
  }

  /* ═══════════════ 关卡配置 ═══════════════ */
  /**
   * 根据当前关卡数动态计算关卡配置（材质生成权重和通关目标）
   * 关卡越高，稀有材质的生成概率越大，通关所需的收集目标也会更高
   * @param {number} level - 当前层数
   * @returns {object} 返回包含权重信息和各材质收集目标的配置对象
   */
  function getLevelConfig(level) {
    // 基础权重数组：依次对应 dirt, sand, adamantium, stone, iron, crystal, diamond
    const baseWeights = [0.35, 0.25, 0.25, 0.2, 0.12, 0.06, 0.02];

    // 计算难度偏移量，随关卡增加，最高偏移限制为0.4
    const shift = Math.min(level * 0.015, 0.4);

    // 重新校准各项权重，削弱普通材质，保留/放大稀有材质概率
    const weights = baseWeights.map((w, i) => {
      const f = 1 - i * shift * 0.5;
      return Math.max(0.05, w * f);
    });

    // 归一化权重数组（使总和为 1）
    const totalW = weights.reduce((a, b) => a + b, 0);
    weights.forEach((_, i) => { weights[i] /= totalW; });

    // 目标倍率：随关卡增加而增大目标难度
    const goalMultiplier = 0.8 + level * 0.08;
    const goals = {};
    const baseMap = {
      'dirt': 80,
      'sand': 60,
      'stone': 45,
      'iron': 25,
      'crystal': 12,
      'diamond': 5
    };

    MATERIALS.forEach((m) => {
      if (m.special) return;
      const base = baseMap[m.id] || 0;
      // 计算本关目标（最少不低于 5 个）
      goals[m.id] = Math.max(5, Math.floor(base * goalMultiplier));
    });

    return { weights, goals };
  }

  function getLevelObjective(level) {
    // 默认目标：钻到指定层数（1-based）。之后你给“每关目标表”时可以替换这里的逻辑。
    const base = 50 + (level - 1) * 25;
    const depthTargetLayer = Math.min(LAYERS_PER_LEVEL, Math.max(10, base));
    return {
      type: 'depth',
      depthTargetLayer,
      rewardTarget: 0,
    };
  }

  /* ═══════════════ 加载关卡 ═══════════════ */
  function loadLevel(level) {
    gameState.level = level;
    gameState.levelConfig = getLevelConfig(level);
    gameState.goals = { ...gameState.levelConfig.goals };
    MATERIALS.forEach(m => { gameState.collected[m.id] = 0; });
    gameState.levelObjective = getLevelObjective(level);
    gameState.rewardsCollected = 0;

    // 生成常规地形
    const layers = [];
    const weights = gameState.levelConfig.weights;
    for (let layerIndex = 0; layerIndex < LAYERS_PER_LEVEL; layerIndex++) {
      const isPureDirtLayer = layerIndex >= 200;
      const row = [];
      let adamantiumCount = 0;
      const MAX_ADAMANTIUM_PER_ROW = Math.floor(COLS * 0.3);
      const reduceAdamantiumHere = (level <= 3 && layerIndex < 15);
      const ADAMANTIUM_KEEP_CHANCE_EARLY = 0.12;

      for (let c = 0; c < COLS; c++) {
        let matId = isPureDirtLayer ? 'dirt' : getRandomMaterialId(weights);

        // 前3关的前15层：大幅降低金刚石出现
        if (reduceAdamantiumHere && matId === 'adamantium' && Math.random() > ADAMANTIUM_KEEP_CHANCE_EARLY) {
          const pool = ['dirt', 'sand', 'stone'];
          matId = pool[Math.floor(Math.random() * pool.length)];
        }

        // 如果金刚石溢出，则强制换成沙砾或泥土
        if (matId === 'adamantium') {
          if (adamantiumCount >= MAX_ADAMANTIUM_PER_ROW) {
            matId = Math.random() > 0.5 ? 'dirt' : 'sand';
          } else {
            adamantiumCount++;
          }
        }

        const mat = getMaterialById(matId);
        row.push({
          materialId: matId,
          hitsLeft: mat.hits,
          maxHits: mat.hits,
        });
      }
      layers.push(row);
    }
    gameState.layers = layers;

    // 注入特殊材质
    injectSpecialMaterials();

    // 初始化玩家
    const spawnCol = Math.floor(COLS / 2) - 1;
    gameState.player = {
      x: spawnCol * BLOCK_SIZE + (BLOCK_SIZE - PLAYER_WIDTH) / 2,
      y: -PLAYER_HEIGHT - 2, // 初始位置在地面上一点点
      vx: 0,
      vy: 0,
      onGround: false,
      // 属性
      hp: 2, // 改为 2 次受击次数限制
      durability: 100,
      baseMaxSpeed: BASE_MAX_SPEED,
      baseAccel: BASE_ACCEL,
      baseDecel: BASE_DECEL,
      activeEffects: [],
      // 动画
      hurtTimer: 0,
      drillAngle: 0,
      wobblePhase: 0,
      isDrilling: false,
      // 临时速度（铁矿脉）
      ironBoostTimer: 0,
    };
    gameState.surfaceHoles = new Array(COLS).fill(false); // 记录地表哪些位置被钻开了

    gameState.cameraY = -100; // 与限制值对齐，防止开屏抖动
    gameState.fallingBlocks = [];
    gameState.particles.sparks = [];
    gameState.drillCooldown = 0;
    gameState.won = false;
    gameState.dead = false;
    gameState.started = false;
    gameState.duraTimer = 0;
    gameState.warningZones = [];
    gameState.levelTimeLeft = LEVEL_TIME_SECONDS;
    gameTime = 0;

    // 清空场景道具
    activePowerupItems = [];
    toastMessages = [];

    document.getElementById('overlay-start').classList.remove('hidden');
    document.getElementById('overlay-win').classList.add('hidden');
    updateStatsPanel();
  }

  /* ═══════════════ 特殊材质注入 ═══════════════ */
  function injectSpecialMaterials() {
    for (const sm of SPECIAL_MATERIALS) {
      for (const [startLayer, endLayer] of sm.depthRanges) {
        if (startLayer >= 200) continue;
        const end = Math.min(endLayer, 199);
        let placed = 0;

        // 在区间内随机放置，检查通道
        let attempts = 0;
        while (placed < sm.maxPerRegion && attempts < 50) {
          attempts++;
          const r = startLayer + Math.floor(Math.random() * (end - startLayer + 1));
          const c = Math.floor(Math.random() * COLS);

          // 验证通道：该行必须至少有2列非特殊连续可通过
          if (!canPlaceSpecial(r, c)) continue;

          const block = gameState.layers[r][c];
          block.materialId = sm.id;
          block.hitsLeft = sm.hits;
          block.maxHits = sm.hits;
          placed++;
        }
      }
    }
  }

  /**
   * 检查在 (row, col) 放置特殊材质后是否仍有 ≥2 列向下通畅
   */
  function canPlaceSpecial(row, col) {
    // 模拟放置
    const origMat = gameState.layers[row][col].materialId;
    gameState.layers[row][col].materialId = 'hardrock'; // 临时

    let freeCount = 0;
    for (let c = 0; c < COLS; c++) {
      const bl = gameState.layers[row][c];
      const mat = getMaterialById(bl.materialId);
      if (!mat.special) {
        freeCount++;
        if (freeCount >= 2) {
          gameState.layers[row][col].materialId = origMat; // 恢复
          return true;
        }
      } else {
        // 特殊材质不能连续
        freeCount = 0;
      }
    }
    // 也检查非连续但总数≥2
    let totalFree = 0;
    for (let c = 0; c < COLS; c++) {
      const mat = getMaterialById(gameState.layers[row][c].materialId);
      if (!mat.special) totalFree++;
    }
    gameState.layers[row][col].materialId = origMat;
    return totalFree >= COLS - 3; // 大部分通道保持开放
  }

  /* ═══════════════ Canvas 尺寸 ═══════════════ */
  function resizeCanvas() {
    const wrap = canvas.parentElement;
    const w = wrap.clientWidth;
    const h = wrap.clientHeight;

    // 移动端适配：优先保证可见行数，但也要考虑宽度
    const isMobile = window.innerWidth <= 768;
    const targetScale = isMobile ?
      Math.min(w / (COLS * BLOCK_SIZE), h / (ROWS_VISIBLE * BLOCK_SIZE)) :
      Math.min(w / (COLS * BLOCK_SIZE), h / (ROWS_VISIBLE * BLOCK_SIZE), 2);

    canvas.width = COLS * BLOCK_SIZE;
    canvas.height = ROWS_VISIBLE * BLOCK_SIZE;
    canvas.style.width = (COLS * BLOCK_SIZE * targetScale) + 'px';
    canvas.style.height = (ROWS_VISIBLE * BLOCK_SIZE * targetScale) + 'px';
  }

  /* ═══════════════ 输入 ═══════════════ */
  function setupInput() {
    document.addEventListener('keydown', e => {
      if (['ArrowLeft', 'ArrowRight', 'ArrowDown', 'KeyA', 'KeyD', 'KeyS'].includes(e.code)) {
        e.preventDefault();
      }
      gameState.keys[e.code] = true;
      if (!gameState.started && (e.code.startsWith('Arrow') || e.code.startsWith('Key'))) {
        AudioManager.init();
        gameState.started = true;
        document.getElementById('overlay-start').classList.add('hidden');
      }
    });
    document.addEventListener('keyup', e => { gameState.keys[e.code] = false; });
    canvas.addEventListener('click', (e) => {
      AudioManager.init(); // [AUDIO] 初始化音频上下文
      if (!gameState.started) {
        gameState.started = true;
        document.getElementById('overlay-start').classList.add('hidden');
        return;
      }

      // 处理通关界面的 "下一关" 按钮点击
      if (gameState.levelCompleted) {
        const rect = canvas.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        
        // 由于缩放可能影响坐标，我们假设绘制时没有应用额外的 css 缩放
        // ratio 计算在 setupCanvas 里处理了，如果是 CSS 造成的差别会反映在 clientX 和 rect 上
        // Canvas 的实际分辨率系坐标我们需要换算
        const scaleX = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;
        const cx = x * scaleX;
        const cy = y * scaleY;

        const panelX = canvas.width / 2;
        const panelY = canvas.height / 2;
        
        // "进入下一关" 按钮位置: x: panelX - 80, y: panelY + 20, w: 160, h: 40
        if (cx >= panelX - 80 && cx <= panelX + 80 && cy >= panelY + 20 && cy <= panelY + 60) {
          gameState.levelCompleted = false;
          
          const nextLvl = gameState.level + 1;
          gameState.levelTimeLeft += 10; // 奖励 10 秒
          
          gameState.showRewardPopup = true; // 显示 +10s 弹窗
          gameState.popupTimer = 0;
          
          // 继承生命、时间、道具
          const hp = gameState.player.hp;
          const dura = gameState.player.durability;
          const effects = gameState.player.activeEffects;
          const props = { ...gameState.props };
          const timeLeft = gameState.levelTimeLeft;

          loadLevel(nextLvl);

          gameState.player.hp = hp;
          gameState.player.durability = dura;
          gameState.player.activeEffects = effects;
          gameState.props = props;
          gameState.levelTimeLeft = timeLeft;
        }
        return;
      }

      // 处理失败界面的 "重新挑战" 按键点击
      if (gameState.dead) {
        const rect = canvas.getBoundingClientRect();
        const scaleX = canvas.width / rect.width;
        const scaleY = canvas.height / rect.height;
        const cx = (e.clientX - rect.left) * scaleX;
        const cy = (e.clientY - rect.top) * scaleY;

        const panelX = canvas.width / 2;
        const panelY = canvas.height / 2;
        if (cx >= panelX - 80 && cx <= panelX + 80 && cy >= panelY + 20 && cy <= panelY + 60) {
          AudioManager.init();
          loadLevel(gameState.level);
        }
        return;
      }
    });

    document.getElementById('btn-restart').addEventListener('click', () => {
      AudioManager.init();
      loadLevel(gameState.level);
    });
    document.getElementById('btn-next-level').addEventListener('click', () => {
      AudioManager.init();
      loadLevel(gameState.level + 1);
      document.getElementById('btn-next-level').style.display = 'none';
    });
    document.getElementById('btn-continue').addEventListener('click', () => {
      AudioManager.init();
      loadLevel(gameState.level + 1);
      document.getElementById('overlay-win').classList.add('hidden');
      document.getElementById('btn-next-level').style.display = 'none';
    });

    // ── 移动端控制 ──
    const panel = document.querySelector('.panel');
    const toggleBtn = document.getElementById('btn-panel-toggle');
    if (toggleBtn) {
      toggleBtn.addEventListener('click', () => {
        panel.classList.toggle('active');
        toggleBtn.textContent = panel.classList.contains('active') ? '✖' : '📊';
      });
    }

    // ── 移动端 Canvas 虚拟按键触控 ──
    const handleCanvasTouch = (e) => {
      // 如果处于结算或死亡状态，交由 click 事件处理弹窗按钮
      if (gameState.levelCompleted || gameState.dead) {
        // 如果是松开手指（或者是鼠标点击），只在这时不阻止默认事件，让系统 click 生效
        if (e.type === 'touchend' || e.type === 'mouseup') return;
      }

      // 如果碰到了 Canvas，就阻止默认滚动
      if (e.cancelable) e.preventDefault();

      // 初始化音频和游戏状态
      AudioManager.init(); 
      if (!gameState.started) {
        gameState.started = true;
        document.getElementById('overlay-start').classList.add('hidden');
      }

      // 重置方向键
      gameState.keys['ArrowLeft'] = false;
      gameState.keys['ArrowRight'] = false;
      gameState.keys['ArrowDown'] = false;

      const rect = canvas.getBoundingClientRect();
      const scaleX = canvas.width / rect.width;
      const scaleY = canvas.height / rect.height;

      // 把 touch 和 鼠标(如果是按下状态) 统一合并计算
      let pointers = [];
      if (e.touches) {
        for (let i = 0; i < e.touches.length; i++) pointers.push(e.touches[i]);
      } else if (e.buttons > 0) { // 鼠标左键按下时
        pointers.push(e);
      }

      // 新的控制区布局：
      // 左侧：左右按键 (x <= 140, y > H - 80)
      // 右侧：下钻按键 (x > W - 100, y > H - 90)
      for (let pt of pointers) {
        const cx = (pt.clientX - rect.left) * scaleX;
        const cy = (pt.clientY - rect.top) * scaleY;

        if (cy >= canvas.height - 80) { 
          if (cx < 70) {
            gameState.keys['ArrowLeft'] = true;
          } else if (cx >= 70 && cx < 140) {
            gameState.keys['ArrowRight'] = true;
          } else if (cx > canvas.width - 100) {
            gameState.keys['ArrowDown'] = true;
          }
        } else if (cy >= canvas.height - 110 && cx > canvas.width - 100) {
          // 下钻按钮稍微大一点，如果点到更上面一点点也算下钻
          gameState.keys['ArrowDown'] = true;
        }
      }
    };

    // 绑定触摸
    canvas.addEventListener('touchstart', handleCanvasTouch, { passive: false });
    canvas.addEventListener('touchmove', handleCanvasTouch, { passive: false });
    canvas.addEventListener('touchend', handleCanvasTouch, { passive: false });
    canvas.addEventListener('touchcancel', handleCanvasTouch, { passive: false });
    
    // 绑定鼠标用于电脑端测试或某些没有模拟触屏的开发环境
    canvas.addEventListener('mousedown', handleCanvasTouch);
    canvas.addEventListener('mousemove', handleCanvasTouch);
    canvas.addEventListener('mouseup', handleCanvasTouch);
    canvas.addEventListener('mouseleave', handleCanvasTouch);
  }

  function setupUI() {
    document.getElementById('level-num').textContent = gameState.level;
  }

  /* ═══════════════ UI 面板 ═══════════════ */
  function updateStatsPanel() {
    document.getElementById('level-num').textContent = gameState.level;
    const currentLayer = getCurrentLayerIndex();
    document.getElementById('current-layer').textContent = Math.min(currentLayer + 1, LAYERS_PER_LEVEL);
    document.getElementById('depth').textContent = Math.floor(currentLayer * 2);

    const timeEl = document.getElementById('time-left');
    if (timeEl) timeEl.textContent = formatTimeMMSS(gameState.levelTimeLeft);

    const mc = document.getElementById('material-counts');
    mc.innerHTML = '';
    MATERIALS.forEach(m => {
      if (m.special) return;
      const row = document.createElement('div');
      row.className = 'material-row';
      const goal = gameState.goals[m.id];
      if (goal !== undefined) row.classList.toggle('goal-met', gameState.collected[m.id] >= goal);
      row.style.setProperty('--mat-color', m.color);
      row.innerHTML = `
        <span class="name">${m.name}</span>
        <span class="count">${gameState.collected[m.id] || 0}</span>
        <span class="goal">/ ${goal ?? '-'}</span>
      `;
      mc.appendChild(row);
    });

    const gc = document.getElementById('goal-counts');
    gc.innerHTML = '';
    if (gameState.levelObjective && gameState.levelObjective.type === 'depth') {
      const current = Math.min(currentLayer + 1, LAYERS_PER_LEVEL);
      const target = gameState.levelObjective.depthTargetLayer;
      const done = current >= target;
      const el = document.createElement('div');
      el.className = 'material-row' + (done ? ' goal-met' : '');
      el.style.setProperty('--mat-color', '#60a5fa');
      el.innerHTML = `<span class="name">目标深度</span><span class="count">${current} / ${target}</span>`;
      gc.appendChild(el);

      if (gameState.levelObjective.rewardTarget > 0) {
        const rDone = gameState.rewardsCollected >= gameState.levelObjective.rewardTarget;
        const rel = document.createElement('div');
        rel.className = 'material-row' + (rDone ? ' goal-met' : '');
        rel.style.setProperty('--mat-color', '#fbbf24');
        rel.innerHTML = `<span class="name">奖励道具</span><span class="count">${gameState.rewardsCollected} / ${gameState.levelObjective.rewardTarget}</span>`;
        gc.appendChild(rel);
      }
    } else {
      MATERIALS.forEach(m => {
        const g = gameState.goals[m.id];
        if (g === undefined) return;
        const done = (gameState.collected[m.id] || 0) >= g;
        const el = document.createElement('div');
        el.className = 'material-row' + (done ? ' goal-met' : '');
        el.style.setProperty('--mat-color', m.color);
        el.innerHTML = `<span class="name">${m.name}</span><span class="count">${gameState.collected[m.id] || 0} / ${g}</span>`;
        gc.appendChild(el);
      });
    }

    // HP & durability
    const hpEl = document.getElementById('hp-value');
    const duraEl = document.getElementById('dura-value');
    if (hpEl && gameState.player) hpEl.textContent = gameState.player.hp;
    if (duraEl && gameState.player) duraEl.textContent = Math.ceil(gameState.player.durability);

    // ── In-game HUD ──
    const hudLevel = document.getElementById('hud-level');
    const hudHp = document.getElementById('hud-hp');
    const hudLayer = document.getElementById('hud-layer');
    const hudTime = document.getElementById('hud-time');
    if (hudLevel) hudLevel.textContent = gameState.level;
    if (hudHp && gameState.player) hudHp.textContent = gameState.player.hp;
    if (hudLayer) hudLayer.textContent = Math.min(currentLayer + 1, LAYERS_PER_LEVEL);
    if (hudTime) hudTime.textContent = formatTimeMMSS(gameState.levelTimeLeft);
  }

  function formatTimeMMSS(seconds) {
    const s = Math.max(0, Math.ceil(seconds));
    const mm = String(Math.floor(s / 60)).padStart(2, '0');
    const ss = String(s % 60).padStart(2, '0');
    return `${mm}:${ss}`;
  }

  const REWARD_DISAPPEAR_TIME = 20;
  const REWARD_PICKUP_RADIUS = 14;
  let activeRewardItems = [];

  function tryDropReward(x, y) {
    if (Math.random() >= REWARD_DROP_RATE) return;
    activeRewardItems.push({
      x,
      y,
      baseY: y,
      phase: Math.random() * Math.PI * 2,
      age: 0,
    });
  }

  function updateRewardItems(dt) {
    for (const item of activeRewardItems) {
      item.age += dt;
      item.phase += dt * Math.PI * 2;
      item.y = item.baseY + Math.sin(item.phase) * 2;
    }
    activeRewardItems = activeRewardItems.filter(item => item.age < REWARD_DISAPPEAR_TIME);
  }

  function drawRewardItems(ctx, cameraY) {
    for (const item of activeRewardItems) {
      const sy = item.y - cameraY;
      if (sy < -20 || sy > ctx.canvas.height + 20) continue;

      const timeLeft = REWARD_DISAPPEAR_TIME - item.age;
      if (timeLeft < 3 && Math.sin(item.age * 12) < 0) continue;

      // 发光底
      ctx.save();
      const glowAlpha = timeLeft < 3 ? 0.55 + Math.sin(item.phase * 4) * 0.25 : 0.35 + Math.sin(item.phase * 2) * 0.15;
      ctx.globalAlpha = glowAlpha;
      ctx.fillStyle = '#fbbf24';
      ctx.beginPath();
      ctx.arc(item.x, sy, 10, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      // 星形图标
      ctx.save();
      ctx.translate(item.x, sy);
      ctx.fillStyle = '#ffffff';
      ctx.globalAlpha = 0.95;
      ctx.beginPath();
      for (let i = 0; i < 10; i++) {
        const ang = (Math.PI * 2 / 10) * i - Math.PI / 2;
        const rad = i % 2 === 0 ? 6 : 2.6;
        const px = Math.cos(ang) * rad;
        const py = Math.sin(ang) * rad;
        if (i === 0) ctx.moveTo(px, py);
        else ctx.lineTo(px, py);
      }
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  function checkRewardPickup(player) {
    const picked = [];
    activeRewardItems = activeRewardItems.filter(item => {
      const dx = item.x - (player.x + PLAYER_WIDTH / 2);
      const dy = item.y - (player.y + PLAYER_HEIGHT / 2);
      if (Math.sqrt(dx * dx + dy * dy) < REWARD_PICKUP_RADIUS) {
        picked.push(item);
        return false;
      }
      return true;
    });
    return picked;
  }

  /* ═══════════════ 工具函数 ═══════════════ */
  function getCurrentLayerIndex() {
    const py = gameState.player.y + PLAYER_HEIGHT * 0.5;
    return Math.floor(py / BLOCK_SIZE);
  }

  function getBlockAt(layerIndex, col) {
    if (layerIndex < 0 || layerIndex >= gameState.layers.length) return null;
    const row = gameState.layers[layerIndex];
    if (!row || col < 0 || col >= row.length) return null;
    return row[col];
  }

  /* ═══════════════ 钻击逻辑 ═══════════════ */
  /**
   * 处理玩家向指定方向发起钻击动作
   * 包含：冷却判断、目标方块定位、特殊材质道具检测、属性扣减、触发破碎等
   * @param {string} direction - 钻地发起的方向，可选值为 'down', 'left', 'right'
   */
  function tryDrill(direction) {
    if (gameState.drillCooldown > 0) return;
    const p = gameState.player;
    const centerX = p.x + PLAYER_WIDTH / 2;
    const drillTargetY = p.y + PLAYER_HEIGHT - 4;

    let layerIndex, col;
    if (direction === 'down') {
      layerIndex = Math.floor((p.y + PLAYER_HEIGHT) / BLOCK_SIZE);
      col = Math.floor(centerX / BLOCK_SIZE);
    } else if (direction === 'left') {
      layerIndex = Math.floor(drillTargetY / BLOCK_SIZE);
      col = Math.floor((p.x - 1) / BLOCK_SIZE);
    } else {
      layerIndex = Math.floor(drillTargetY / BLOCK_SIZE);
      col = Math.floor((p.x + PLAYER_WIDTH) / BLOCK_SIZE);
    }

    const block = getBlockAt(layerIndex, col);
    if (!block || !block.materialId) return;

    const mat = getMaterialById(block.materialId);
    const blockCenterX = col * BLOCK_SIZE + BLOCK_SIZE / 2;
    const blockCenterY = layerIndex * BLOCK_SIZE + BLOCK_SIZE / 2;

    p.isDrilling = true;
    AudioManager.play('drill'); // 播放钻地音效

    // ── 特殊材质判定 ──
    if (mat.special) {
      const canBreak = mat.requiredTools.some(t => hasEffect(p, t));
      if (!canBreak) {
        // 无道具，钻击无效
        gameState.drillCooldown = DRILL_COOLDOWN;
        // 合金钢板消耗少量耐久
        if (mat.duraCostNoTool > 0) {
          p.durability = Math.max(0, p.durability - mat.duraCostNoTool);
        }
        // 视觉反馈：震动
        screenShake = 0.05;
        // 增加极微小的反向推力，防止钻击不可破坏墙壁时“粘死”在墙上
        if (direction === 'left') p.x += 0.2;
        if (direction === 'right') p.x -= 0.2;
        return;
      }
      // 有道具时，使用有效钻碎次数
      block.hitsLeft--;
      gameState.drillCooldown = DRILL_COOLDOWN;

      if (block.hitsLeft > 0) {
        gameState.particles.emitBlockBreak(blockCenterX, blockCenterY, mat);
        AudioManager.play('break');
        return;
      }

      // 特殊材质破碎
      gameState.particles.emitBreakthroughSparks(blockCenterX, blockCenterY);
      block.materialId = null;
      block.hitsLeft = 0;
      // 特殊材质破碎后道具概率翻倍
      tryDropPowerup(blockCenterX, blockCenterY, mat.id, true, p.activeEffects);
      screenShake = 0.12;
      checkGravity();
      return;
    }

    // ── 常规材质钻击 ──
    // 应用道具效果的有效钻碎次数
    const effectiveMax = getEffectiveHits(p, block.maxHits);
    if (block.hitsLeft > effectiveMax) {
      block.hitsLeft = effectiveMax;
    }

    block.hitsLeft--;
    gameState.drillCooldown = DRILL_COOLDOWN;

    // 耐久度消耗（常规岩石 0.5，金刚石 2.0）
    const matIdx = MATERIALS.indexOf(mat);
    if (matIdx >= 2) { // stone以上材质都会损耗耐久
      const baseCost = mat.duraCostPerHit || 0.5;
      const duraCostMult = getDuraCostMultiplier(p);
      p.durability = Math.max(0, p.durability - baseCost * duraCostMult);
    }

    if (block.hitsLeft > 0) {
      gameState.particles.emitBlockBreak(blockCenterX, blockCenterY, mat);
      AudioManager.play('break');
      return;
    }

    // 方块被钻碎：连锁消除 (手动挖掘至少要消1个)
    cascadeBreakBlocks(layerIndex, col, block.materialId, 1);
    AudioManager.play('break'); // 连锁消除的第一块破碎声
    screenShake = 0.08;
    checkWin();
    return true;
  }

  /* ═══════════════ 连锁消除 ═══════════════ */
  const FALLING_BLOCK_DELAY = 2.0; // 悬空方块在下落前的延迟悬浮时间（秒）

  /**
   * 触发方块被破坏后的同色连锁消除算法（广度/深度优先遍历）
   * @param {number} layerIndex - 被打破方块所在的层（行）索引
   * @param {number} col - 被打破方块的列索引
   * @param {string} materialId - 被打破方块的材质ID，用于匹配同色方块
   */
  function cascadeBreakBlocks(layerIndex, col, materialId, minCount = 4) {
    const visited = new Set();               // 用于记录已检查过的方块坐标防止死循环
    const stack = [{ layerIndex, col }];     // 搜索栈
    const brokenCells = [];                  // 最终收集到需要连带破坏的同类格子
    const dirs = [                           // 上下左右四个相邻方向
      { dr: 1, dc: 0 },
      { dr: -1, dc: 0 },
      { dr: 0, dc: 1 },
      { dr: 0, dc: -1 },
    ];

    // 1. 基于 DFS（深度优先查找）寻找所有相连的同色方块
    while (stack.length) {
      const cur = stack.pop();
      const key = cur.layerIndex + ':' + cur.col;
      if (visited.has(key)) continue;
      visited.add(key);

      const bl = getBlockAt(cur.layerIndex, cur.col);
      // 如果方块不存在或材质不符则跳过
      if (!bl || bl.materialId !== materialId) continue;

      // 如果打破的是第一层方块，记录地表洞口
      if (cur.layerIndex === 0) {
        gameState.surfaceHoles[cur.col] = true;
      }

      brokenCells.push({ layerIndex: cur.layerIndex, col: cur.col });

      // 遍历四个方向将其加入栈
      for (const d of dirs) {
        const nr = cur.layerIndex + d.dr;
        const nc = cur.col + d.dc;
        if (nr < 0 || nr >= LAYERS_PER_LEVEL || nc < 0 || nc >= COLS) continue;
        stack.push({ layerIndex: nr, col: nc });
      }
    }

    if (!brokenCells.length || brokenCells.length < minCount) return false;

    // 2. 将消除的同类数量加入计分与目标收集
    gameState.collected[materialId] = (gameState.collected[materialId] || 0) + brokenCells.length;

    const mat = getMaterialById(materialId);
    const p = gameState.player;

    // 3. 执行实际销毁并触发可能掉落的道具与特效
    brokenCells.forEach(cell => {
      const bl = getBlockAt(cell.layerIndex, cell.col);
      if (!bl || !bl.materialId) return;

      const cx = cell.col * BLOCK_SIZE + BLOCK_SIZE / 2;
      const cy = cell.layerIndex * BLOCK_SIZE + BLOCK_SIZE / 2;

      // 播放粒子特效
      gameState.particles.emitBlockBreak(cx, cy, mat);

      // 清除方块数据
      bl.materialId = null;
      bl.hitsLeft = 0;

      // 尝试掉落道具（此处非特殊材质概率）
      tryDropPowerup(cx, cy, materialId, false, p.activeEffects);

      // 奖励道具：任意方块被钻碎都有 1% 概率掉落
      tryDropReward(cx, cy);
    });

    // 4. 材质收集的特殊机制（附加奖励）
    if (materialId === 'crystal') {
      // 蓝晶矿可恢复大量耐久度
      p.durability = Math.min(100, p.durability + brokenCells.length * 10);
      toastMessages.push({ text: `耐久+${brokenCells.length * 10}`, color: '#25a4ff', age: 0 });
    }
    if (materialId === 'iron') {
      // 铁矿脉可临时提升玩家移动速度
      p.ironBoostTimer = 10; // 持续10秒
      toastMessages.push({ text: '速度提升！持续10秒', color: '#d26b43', age: 0 });
    }

    // 5. 任何消除之后都必须检查物理以触发上方的方块下落
    checkGravity();
  }

  /* ═══════════════ 重力检查 ═══════════════ */
  /**
   * 检测地形系统中哪些方块已失去支撑需要下落。
   * 该函数将寻找所有悬空的方块连通分量，如果方块失去了连通到底层的支撑，它将转化为掉落物。
   */
  function checkGravity() {
    let compGrid = []; // 用于记录地图中每个格子属于哪个连通图组件 (id)
    for (let r = 0; r < LAYERS_PER_LEVEL; r++) {
      compGrid.push(new Array(COLS).fill(0));
    }

    let components = [];
    let compCount = 0;

    // 1. 扫描地图，提取出所有的相同材质的"连通在一起的方块"形成组件（Component）
    for (let r = 0; r < LAYERS_PER_LEVEL; r++) {
      const row = gameState.layers[r];
      if (!row) continue;
      for (let c = 0; c < COLS; c++) {
        const cell = row[c];
        // 如果发现一块新方块并没有被归类入已知的组件，则开始 BFS 搜索组成新组件
        if (cell && cell.materialId && compGrid[r][c] === 0) {
          compCount++;
          let comp = { id: compCount, blocks: [], materialId: cell.materialId, supported: false };
          components.push(comp);

          let queue = [[r, c]];
          compGrid[r][c] = compCount;

          let head = 0;
          while (head < queue.length) {
            let [cr, cc] = queue[head++];
            comp.blocks.push({ r: cr, c: cc, cell: gameState.layers[cr][cc] });

            // 如果此组件有任何一方块接触到底部，则认为受到了世界底部的支撑
            if (cr === LAYERS_PER_LEVEL - 1) comp.supported = true;

            const dirs = [[1, 0], [-1, 0], [0, 1], [0, -1]];
            for (let d of dirs) {
              const nr = cr + d[0];
              const nc = cc + d[1];
              if (nr >= 0 && nr < LAYERS_PER_LEVEL && nc >= 0 && nc < COLS) {
                const ncell = gameState.layers[nr][nc];
                // 仅同色方块被视为同一组件的黏合
                if (ncell && ncell.materialId === cell.materialId && compGrid[nr][nc] === 0) {
                  compGrid[nr][nc] = compCount;
                  queue.push([nr, nc]);
                }
              }
            }
          }
        }
      }
    }

    // 2. 建立不同组件之间的上->下支撑关系
    // supportedBy.get(A) 会返回支撑起 A 组块的所有下方组块 ID
    let supportedBy = new Map();
    for (let r = 0; r < LAYERS_PER_LEVEL - 1; r++) {
      for (let c = 0; c < COLS; c++) {
        let topId = compGrid[r][c];       // 当前格子组件id
        let botId = compGrid[r + 1][c];   // 正下方格子组件id

        // 如果上方和下方都是实体块，且属于不同的组件
        // 就意味着 botId 所在组件被压着起支撑作用，支撑了 topId
        if (topId > 0 && botId > 0 && topId !== botId) {
          if (!supportedBy.has(botId)) supportedBy.set(botId, new Set());
          supportedBy.get(botId).add(topId);
        }
      }
    }

    // 3. 递归向上传导支撑力：受到地面支撑的组件，会把支撑力传给压在它上面的组件
    let queue = components.filter(c => c.supported);
    let head = 0;
    while (head < queue.length) {
      let cur = queue[head++];
      if (supportedBy.has(cur.id)) {
        for (let topId of supportedBy.get(cur.id)) {
          let topComp = components[topId - 1];
          // 把压在身上的组件标记为 "已支撑" (防止自由下落)，并加入队伍继续向上传导
          if (!topComp.supported) {
            topComp.supported = true;
            queue.push(topComp);
          }
        }
      }
    }

    // 4. 所有无法从底部获得支撑的组件标记为自由悬空下落
    for (let comp of components) {
      if (!comp.supported) {
        // 使用 groupId 将整个悬空组件绑定在一起掉落
        const groupId = Math.random().toString(36).substr(2, 9);
        for (let b of comp.blocks) {
          // 转入掉落物体数组进行动力学运算
          gameState.fallingBlocks.push({
            groupId: groupId,
            x: b.c * BLOCK_SIZE,
            y: b.r * BLOCK_SIZE,
            vy: 0,
            delay: FALLING_BLOCK_DELAY, // 延迟掉落缓冲
            materialId: b.cell.materialId,
            hitsLeft: b.cell.hitsLeft,
            maxHits: b.cell.maxHits
          });
          // 在原地形网格中清除它们
          gameState.layers[b.r][b.c].materialId = null;
          gameState.layers[b.r][b.c].hitsLeft = 0;
        }
      }
    }
  }

  /* ═══════════════ 碰撞 ═══════════════ */
  function resolvePlayerCollisionX() {
    const p = gameState.player;
    // 垂直方向缩进：显著增大垂直偏移，确保跑动时绝对不会检测到脚底或头顶的砖块
    const marginY = 6;

    // 水平方向检测范围应包含角色占据的所有列
    const minCol = Math.max(0, Math.floor(p.x / BLOCK_SIZE));
    const maxCol = Math.min(COLS - 1, Math.floor((p.x + PLAYER_WIDTH) / BLOCK_SIZE));
    const minRow = Math.max(0, Math.floor((p.y + marginY) / BLOCK_SIZE));
    const maxRow = Math.min(LAYERS_PER_LEVEL - 1, Math.floor((p.y + PLAYER_HEIGHT - marginY) / BLOCK_SIZE));

    for (let row = minRow; row <= maxRow; row++) {
      for (let c = minCol; c <= maxCol; c++) {
        const bl = getBlockAt(row, c);
        if (!bl || !bl.materialId) continue;

        const bL = c * BLOCK_SIZE;
        const bR = bL + BLOCK_SIZE;
        const bCenter = bL + BLOCK_SIZE / 2;
        const pCenter = p.x + PLAYER_WIDTH / 2;

        // AABB 重叠检查（带 epsilon 容错，且必须是在同一行高度内有重叠）
        if (p.x + PLAYER_WIDTH > bL + 0.1 && p.x < bR - 0.1) {
          if (pCenter < bCenter) {
            p.x = bL - PLAYER_WIDTH;
            if (p.vx > 0) p.vx = 0;
          } else {
            p.x = bR;
            if (p.vx < 0) p.vx = 0;
          }
        }
      }
    }
  }

  function resolvePlayerCollisionY() {
    const p = gameState.player;
    // 水平方向缩进：垂直移动时，忽略靠近身体两侧边缘的碰撞，防止被侧墙“绊住”向上或向下的动作
    // 将 2px 下调至 1px，以支持更精准的“边缘踩踏”，防止侧向移动时出现漏人穿模
    const marginX = 1;
    const minCol = Math.max(0, Math.floor((p.x + marginX) / BLOCK_SIZE));
    const maxCol = Math.min(COLS - 1, Math.floor((p.x + PLAYER_WIDTH - marginX) / BLOCK_SIZE));
    const minRow = Math.max(0, Math.floor(p.y / BLOCK_SIZE));
    const maxRow = Math.min(LAYERS_PER_LEVEL - 1, Math.floor((p.y + PLAYER_HEIGHT) / BLOCK_SIZE));

    // 1. 检测静态地形碰撞
    for (let row = minRow; row <= maxRow; row++) {
      for (let c = minCol; c <= maxCol; c++) {
        const bl = getBlockAt(row, c);
        if (!bl || !bl.materialId) continue;

        const bT = row * BLOCK_SIZE;
        const bB = bT + BLOCK_SIZE;
        const bCenter = bT + BLOCK_SIZE / 2;
        const pCenter = p.y + PLAYER_HEIGHT / 2;

        if (p.y + PLAYER_HEIGHT > bT + 0.1 && p.y < bB - 0.1) {
          if (pCenter < bCenter) {
            p.y = bT - PLAYER_HEIGHT;
            if (p.vy > 0) {
              p.vy = 0;
              p.onGround = true;
            }
          } else {
            p.y = bB;
            if (p.vy < 0) p.vy = 0;
          }
        }
      }
    }

    // 2. 检测正在下落的动态方块碰撞 (让角色可以站在落石上)
    for (const fb of gameState.fallingBlocks) {
      if (fb.delay > 0) continue; // 忽略还在悬浮阶段的方块

      // 水平 AABB 检查 (同步使用 1px 容错)
      if (p.x + PLAYER_WIDTH - marginX > fb.x && p.x + marginX < fb.x + BLOCK_SIZE) {
        const bT = fb.y;
        const bB = bT + BLOCK_SIZE;

        // 如果玩家底部落在方块顶部附近
        if (p.vy >= 0 && p.y + PLAYER_HEIGHT > bT && p.y + PLAYER_HEIGHT < bT + 12) {
          p.y = bT - PLAYER_HEIGHT;
          p.vy = fb.vy; // 同步落石速度，使其看起来是踩在上面
          p.onGround = true;
        }
      }
    }
  }

  /* ═══════════════ 关卡结算触发 ═══════════════ */
  function transitionToNextLevel() {
    gameState.levelCompleted = true; // 触发绘制 通关弹窗 并在点击时实际跳转
  }

  /* ═══════════════ 胜利检查 ═══════════════ */
  function checkWin() {
    // 新目标系统：深度/奖励道具（默认只启用深度）
    if (gameState.levelObjective && gameState.levelObjective.type === 'depth') {
      const current = Math.min(getCurrentLayerIndex() + 1, LAYERS_PER_LEVEL);
      const depthOk = current >= gameState.levelObjective.depthTargetLayer;
      const rewardOk = gameState.rewardsCollected >= (gameState.levelObjective.rewardTarget || 0);
      if (depthOk && rewardOk) {
        gameState.won = true;
        document.getElementById('win-message').textContent = `关卡 ${gameState.level} 完成！`;
        document.getElementById('overlay-win').classList.remove('hidden');
        document.getElementById('btn-next-level').style.display = 'inline-block';
      }
      return;
    }

    let allMet = true;
    for (const m of MATERIALS) {
      const g = gameState.goals[m.id];
      if (g != null && (gameState.collected[m.id] || 0) < g) {
        allMet = false;
        break;
      }
    }
    if (allMet) {
      gameState.won = true;
      document.getElementById('win-message').textContent = `关卡 ${gameState.level} 完成！`;
      document.getElementById('overlay-win').classList.remove('hidden');
      document.getElementById('btn-next-level').style.display = 'inline-block';
    }
  }

  /* ═══════════════ 主更新（每帧调用） ═══════════════ */
  /**
   * 游戏的核心 Update 循环。在每一帧被 requestAnimationFrame 调用。
   * 负责处理：落石物理抛物线计算、玩家的惯性移动与重力、AABB碰撞检测、以及状态增益结算
   * @param {number} dt - 帧间间隔时间（秒），用于独立于帧率的物理模拟 (Delta Time)
   */
  function update(dt) {
    // 如果没有开始，或者已经结束（胜利或失败），或者正在显示通关换关弹窗，则不再执行帧更新
    if (!gameState.started || gameState.won || gameState.dead || gameState.levelCompleted) return;

    // 强制限制最大步长，以防止后台切回来或卡顿时引起严重的物理穿模
    dt = Math.min(dt, 0.05);
    gameTime += dt;
    gameState.levelTimeLeft -= dt;
    if (gameState.levelTimeLeft <= 0) {
      gameState.levelTimeLeft = 0;
      gameState.dead = true;
      AudioManager.play('game_over'); // 播放游戏结束音效
      return;
    }
    const p = gameState.player;

    // ── 落石物理 ──
    const FALLING_GRAVITY = 150; // 原为 220
    const MAX_FALL_SPEED = 180;   // 原为 260

    let oldFallingBlocks = gameState.fallingBlocks;
    gameState.fallingBlocks = [];

    let groups = {};
    for (let fb of oldFallingBlocks) {
      if (!fb.groupId) fb.groupId = Math.random().toString(36).substr(2, 9);
      if (!groups[fb.groupId]) groups[fb.groupId] = [];
      groups[fb.groupId].push(fb);
    }

    let survivingFallingBlocks = [];

    for (let groupId in groups) {
      let group = groups[groupId];

      let delayCount = 0;
      for (let fb of group) {
        if (fb.delay > 0) {
          fb.delay -= dt;
          delayCount++;
        }
      }

      if (delayCount > 0) {
        survivingFallingBlocks.push(...group);
        continue;
      }

      let gvy = group[0].vy + FALLING_GRAVITY * dt;
      if (gvy > MAX_FALL_SPEED) gvy = MAX_FALL_SPEED;

      let lands = false;
      let hitsColor = false;
      let hitColsRows = [];

      for (let fb of group) {
        fb.vy = gvy;
        let nextY = fb.y + gvy * dt;
        const col = Math.floor(fb.x / BLOCK_SIZE);
        const nextLayer = Math.floor((nextY + BLOCK_SIZE) / BLOCK_SIZE);

        if (nextLayer >= LAYERS_PER_LEVEL) {
          lands = true;
        } else if (nextLayer >= 0) {
          const support = getBlockAt(nextLayer, col);
          if (support && support.materialId && (nextY + BLOCK_SIZE) >= nextLayer * BLOCK_SIZE) {
            lands = true;
            if (support.materialId === group[0].materialId) {
              hitsColor = true;
              hitColsRows.push({ r: nextLayer, c: col });
            }
          }
        }
      }

      // 砸中玩家：扣除1次生命，破坏该落石，如果有护盾则抵挡，并且消除掉在这个落石上的道具
      let px2 = p.x + PLAYER_WIDTH;
      let py2 = p.y + PLAYER_HEIGHT;
      let hitOccurred = false;
      let hitBlock = null;

      for (let i = 0; i < group.length; i++) {
        let fb = group[i];
        let nY = fb.y + gvy * dt;
        let fx2 = fb.x + BLOCK_SIZE;
        let fy2 = nY + BLOCK_SIZE;

        if (fb.x < px2 && fx2 > p.x && nY < py2 && fy2 > p.y && gvy > 0) {
          hitOccurred = true;
          hitBlock = fb;

          if (p.hurtTimer <= 0) {
            // 检查护盾
            if (!hasEffect(p, 'shield')) {
              p.hp -= 1; // 扣除1次生命
              AudioManager.play('hit'); // 播放受击音效
              p.hurtTimer = 0.5;
              screenShake = 0.2;
              toastMessages.push({ text: '受到砸击！', color: '#ff6b6b', age: 0 });
              if (p.hp <= 0) {
                p.hp = 0;
                gameState.dead = true;
              }
            } else {
              toastMessages.push({ text: '护盾破碎！', color: '#00bfff', age: 0 });
              screenShake = 0.1;
              AudioManager.play('shield_break'); // 播放护盾破碎音效
              // 护盾只能抵挡一次伤害，生效后立即移除，并补满HP
              p.activeEffects = p.activeEffects.filter(e => e.id !== 'shield');
              p.hp = 2; // 护盾破碎补满次数
              p.hurtTimer = 0.5; // 无敌帧
            }
          }
          break; // 同一个落石组在同一帧只判定一次中心碰撞
        }
      }

      if (hitOccurred && hitBlock) {
        // 摧毁砸中玩家的这个落石方块
        const mat = getMaterialById(hitBlock.materialId);
        gameState.particles.emitBlockBreak(hitBlock.x + BLOCK_SIZE / 2, hitBlock.y + BLOCK_SIZE / 2, mat);

        // 尝试清除正上方可能存在的道具
        activePowerupItems = activePowerupItems.filter(item => {
          // 如果道具的x在这个落石的x范围内，并且y在落石的上方附近
          const isAbove = item.x >= hitBlock.x && item.x <= hitBlock.x + BLOCK_SIZE &&
            item.y < hitBlock.y && item.y > hitBlock.y - BLOCK_SIZE * 2;
          return !isAbove; // 是的话直接过滤掉（消失）
        });

        // 将砸中的落石从分组中移除，它不再存在
        group = group.filter(fb => fb !== hitBlock);

        // 如果该组落石全被清空了，则跳过后续落地处理
        if (group.length === 0) continue;
      }

      if (lands) {
        let settledPositions = [];
        for (let fb of group) {
          let settleRow = Math.round(fb.y / BLOCK_SIZE);
          let col = Math.floor(fb.x / BLOCK_SIZE);
          if (settleRow >= 0 && settleRow < LAYERS_PER_LEVEL) {
            const row = gameState.layers[settleRow];
            if (row && row[col]) {
              row[col].materialId = fb.materialId;
              row[col].hitsLeft = fb.hitsLeft;
              row[col].maxHits = fb.maxHits;
              settledPositions.push({ r: settleRow, c: col, matId: fb.materialId });
            }
          }
        }

        // 落地后检测是否达成 4 连消除
        let anyBroken = false;
        for (let pos of settledPositions) {
          if (cascadeBreakBlocks(pos.r, pos.c, pos.matId, 4)) {
            anyBroken = true;
          }
        }

        if (anyBroken) {
          AudioManager.play('break');
          checkWin();
        } else {
          checkGravity();
        }
      } else {
        for (let fb of group) {
          fb.y += gvy * dt;
        }
        survivingFallingBlocks.push(...group);
      }
    }

    gameState.fallingBlocks = gameState.fallingBlocks.concat(survivingFallingBlocks);

    // ── 物理惯性移动 ──
    const currentMaxSpeed = getPlayerMaxSpeed(p);
    const currentAccel = getPlayerAccel(p);

    if (gameState.keys['ArrowLeft'] || gameState.keys['KeyA']) {
      p.vx -= currentAccel;
      if (p.vx < -currentMaxSpeed) p.vx = -currentMaxSpeed;
    } else if (gameState.keys['ArrowRight'] || gameState.keys['KeyD']) {
      p.vx += currentAccel;
      if (p.vx > currentMaxSpeed) p.vx = currentMaxSpeed;
    } else {
      // 减速惯性滑行
      if (Math.abs(p.vx) < p.baseDecel) {
        p.vx = 0;
      } else {
        p.vx -= Math.sign(p.vx) * p.baseDecel;
      }
    }

    // 钻击
    p.isDrilling = false;
    if (gameState.keys['ArrowDown'] || gameState.keys['KeyS']) {
      tryDrill('down');
    }
    if (gameState.keys['ArrowLeft'] || gameState.keys['KeyA']) tryDrill('left');
    if (gameState.keys['ArrowRight'] || gameState.keys['KeyD']) tryDrill('right');

    // 横向移动 + 碰撞
    p.x += p.vx;
    resolvePlayerCollisionX();

    // 重力
    p.vy += GRAVITY * dt;
    const PLAYER_MAX_FALL_SPEED = 400;
    if (p.vy > PLAYER_MAX_FALL_SPEED) p.vy = PLAYER_MAX_FALL_SPEED;

    p.onGround = false;
    p.y += p.vy * dt;
    resolvePlayerCollisionY();

    // ── 边界碰撞回弹 ──
    if (p.x < 0) {
      p.x = WALL_BOUNCE_PX;
      p.vx = 0;
    }
    if (p.x > COLS * BLOCK_SIZE - PLAYER_WIDTH) {
      p.x = COLS * BLOCK_SIZE - PLAYER_WIDTH - WALL_BOUNCE_PX;
      p.vx = 0;
    }

    // 掉出世界：如果是到了底部，进入下一关
    if (p.y > LAYERS_PER_LEVEL * BLOCK_SIZE) {
      transitionToNextLevel();
    }

    // 检查死亡（HP归零 或 耐久度归零）
    if (!gameState.dead && !gameState.won) {
      if (p.hp <= 0) {
        p.hp = 0;
        gameState.dead = true;
        AudioManager.play('game_over'); // 播放游戏结束音效
      } else if (p.durability <= 0) {
        p.durability = 0;
        gameState.dead = true;
        AudioManager.play('game_over'); // 播放游戏结束音效
      }
    }

    // 相机
    const targetCamera = p.y - (ROWS_VISIBLE * 0.4) * BLOCK_SIZE;
    gameState.cameraY += (targetCamera - gameState.cameraY) * Math.min(1, dt * 6);

    // 相机限制：始终允许看到地表（-100），直到玩家深入地底
    gameState.cameraY = Math.max(-100, gameState.cameraY);

    // 冷却 & 震动
    if (gameState.drillCooldown > 0) gameState.drillCooldown -= dt;
    if (screenShake > 0) screenShake -= dt * 4;

    // 玩家动画
    if (Math.abs(p.vx) > 0.5) {
      p.wobblePhase += dt * 10;
    }
    if (p.isDrilling) {
      p.drillAngle += 6; // 每帧6°
    }
    if (p.hurtTimer > 0) p.hurtTimer -= dt;

    // 铁矿脉临时速度加成
    if (p.ironBoostTimer > 0) {
      p.ironBoostTimer -= dt;
    }

    // 道具效果过期
    updatePlayerEffects(p, dt);

    // 耐久度持续消耗（挖掘硬材质时）
    if (p.isDrilling) {
      gameState.duraTimer += dt;
      if (gameState.duraTimer >= DURA_DRAIN_INTERVAL) {
        gameState.duraTimer -= DURA_DRAIN_INTERVAL;
      }
    }

    // 场景道具
    updatePowerupItems(dt);
    updateRewardItems(dt);

    // 拾取道具
    const picked = checkPowerupPickup(p, gameState.particles, PLAYER_WIDTH, PLAYER_HEIGHT);
    for (const item of picked) {
      applyPowerupEffect(p, item);
    }

    const rewardPicked = checkRewardPickup(p);
    if (rewardPicked.length) {
      gameState.rewardsCollected += rewardPicked.length;
      toastMessages.push({ text: `获得奖励道具 x${rewardPicked.length}`, color: '#fbbf24', age: 0 });
      AudioManager.play('pickup');
      checkWin();
    }

    // 粒子
    gameState.particles.update(dt);
    updateStatsPanel();
  }

  /**
   * 获取玩家当前最大速度（含所有加成）
   */
  function getPlayerMaxSpeed(player) {
    let speed = getEffectiveMaxSpeed(player);
    if (player.ironBoostTimer > 0) speed = Math.max(speed, 8);
    return speed;
  }

  function getPlayerAccel(player) {
    return getEffectiveAccel(player);
  }

  /* ═══════════════ 方块绘制 ═══════════════ */
  function roundedRectPath(ctx, x, y, w, h, r) {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function drawBlock(ctx, block, bx, by, cameraY) {
    if (!block || !block.materialId) return;
    const mat = getMaterialById(block.materialId);
    const sy = by - cameraY;
    if (sy < -BLOCK_SIZE || sy > ctx.canvas.height + BLOCK_SIZE) return;

    const progress = 1 - (block.hitsLeft / block.maxHits);
    ctx.save();

    const rOuter = 5;
    const rMid = 4;
    const rInner = 3;

    ctx.fillStyle = mat.dark || mat.color;
    roundedRectPath(ctx, bx, sy, BLOCK_SIZE, BLOCK_SIZE, rOuter);
    ctx.fill();

    ctx.fillStyle = mat.color;
    roundedRectPath(ctx, bx + 1, sy + 1, BLOCK_SIZE - 2, BLOCK_SIZE - 2, rMid);
    ctx.fill();

    ctx.fillStyle = mat.light || mat.color;
    roundedRectPath(ctx, bx + 2, sy + 2, BLOCK_SIZE - 5, BLOCK_SIZE - 5, rInner);
    ctx.fill();

    ctx.strokeStyle = 'rgba(255,255,255,0.15)';
    ctx.lineWidth = 1;
    roundedRectPath(ctx, bx + 2, sy + 2, BLOCK_SIZE - 5, BLOCK_SIZE - 5, rInner);
    ctx.stroke();

    // 特殊材质视觉（以及常规材质中的金刚石高光）
    if (mat.special || mat.id === 'adamantium') {
      if (mat.id === 'hardrock') {
        // 裂纹纹理
        ctx.strokeStyle = 'rgba(255,255,255,0.5)';
        ctx.lineWidth = 0.8;
        ctx.beginPath();
        ctx.moveTo(bx + 4, sy + 4); ctx.lineTo(bx + 12, sy + 10);
        ctx.moveTo(bx + 10, sy + 3); ctx.lineTo(bx + 18, sy + 14);
        ctx.moveTo(bx + 6, sy + 14); ctx.lineTo(bx + 14, sy + 20);
        ctx.moveTo(bx + 16, sy + 8); ctx.lineTo(bx + 20, sy + 18);
        ctx.stroke();
        // 被攻击时裂纹闪烁
        if (block.hitsLeft < block.maxHits) {
          ctx.globalAlpha = 0.3 + Math.sin(gameTime * 10) * 0.2;
          ctx.strokeStyle = '#ffffff';
          ctx.lineWidth = 1.2;
          ctx.beginPath();
          ctx.moveTo(bx + 3, sy + 6); ctx.lineTo(bx + 20, sy + 16);
          ctx.stroke();
        }
      } else if (mat.id === 'alloy') {
        // 金属反光效果
        const shimmer = Math.sin(gameTime * 3 + bx * 0.1) * 0.15 + 0.15;
        ctx.globalAlpha = shimmer;
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(bx + 3, sy + 3, 6, 2);
        ctx.fillRect(bx + 14, sy + 10, 5, 2);
        ctx.globalAlpha = 0.6;
        // 螺丝纹理
        ctx.fillStyle = '#888888';
        ctx.beginPath();
        ctx.arc(bx + 5, sy + 5, 2, 0, Math.PI * 2);
        ctx.arc(bx + 19, sy + 5, 2, 0, Math.PI * 2);
        ctx.arc(bx + 5, sy + 19, 2, 0, Math.PI * 2);
        ctx.arc(bx + 19, sy + 19, 2, 0, Math.PI * 2);
        ctx.fill();
      } else if (mat.id === 'adamantium') {
        // 金刚石：极其坚硬的反光结晶质感
        ctx.fillStyle = '#0a0a0a';
        roundedRectPath(ctx, bx, sy, BLOCK_SIZE, BLOCK_SIZE, rOuter);
        ctx.fill();

        // 让切面线条与星点高光都裁剪在圆角范围内
        ctx.save();
        roundedRectPath(ctx, bx, sy, BLOCK_SIZE, BLOCK_SIZE, rOuter);
        ctx.clip();

        ctx.lineWidth = 1;
        // 结晶切面几何线条
        ctx.strokeStyle = 'rgba(255,255,255,0.4)';
        ctx.beginPath();
        ctx.moveTo(bx, sy + 6); ctx.lineTo(bx + 12, sy);
        ctx.moveTo(bx + 12, sy); ctx.lineTo(bx + BLOCK_SIZE, sy + 10);
        ctx.moveTo(bx + BLOCK_SIZE, sy + 10); ctx.lineTo(bx + 14, sy + BLOCK_SIZE);
        ctx.moveTo(bx + 14, sy + BLOCK_SIZE); ctx.lineTo(bx, sy + 18);
        ctx.moveTo(bx + 10, sy + 8); ctx.lineTo(bx + 18, sy + 14);
        ctx.stroke();

        // 星点高光（闪烁）
        const sparkle = Math.sin(gameTime * 5 + bx * 0.2 + sy * 0.3);
        if (sparkle > 0.55) {
          ctx.globalAlpha = Math.min(1, (sparkle - 0.55) / 0.45);
          ctx.fillStyle = '#ffffff';
          // 星点 1
          ctx.beginPath();
          ctx.arc(bx + 8, sy + 8, 1.1 + sparkle * 1.8, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = Math.min(1, ctx.globalAlpha + 0.35);
          ctx.beginPath();
          ctx.arc(bx + 8, sy + 8, 0.6, 0, Math.PI * 2);
          ctx.fill();

          // 星点 2
          ctx.globalAlpha = Math.min(1, (sparkle - 0.55) / 0.45);
          ctx.beginPath();
          ctx.arc(bx + 18, sy + 18, 1.0 + sparkle * 1.2, 0, Math.PI * 2);
          ctx.fill();
          ctx.globalAlpha = Math.min(1, ctx.globalAlpha + 0.35);
          ctx.beginPath();
          ctx.arc(bx + 18, sy + 18, 0.5, 0, Math.PI * 2);
          ctx.fill();
        }

        ctx.restore();
      }
      ctx.globalAlpha = 1;
    }

    // 破碎进度条
    if (progress > 0) {
      ctx.globalAlpha = 0.4 + progress * 0.5;
      ctx.fillStyle = '#ffcc44';
      ctx.fillRect(bx + 3, sy + BLOCK_SIZE - 5, (BLOCK_SIZE - 6) * progress, 2);
      ctx.fillStyle = '#ff8844';
      ctx.fillRect(bx + 3, sy + 4, (BLOCK_SIZE - 6) * progress * 0.7, 1);
      ctx.globalAlpha = 1;
    }
    ctx.restore();
  }

  /* ═══════════════ 角色绘制（像素风钻机）═══════════════ */
  function drawPlayer(ctx, cameraY) {
    const p = gameState.player;
    const sy = p.y - cameraY;
    const cx = p.x + PLAYER_WIDTH / 2;

    // 移动晃动
    const wobbleY = Math.abs(p.vx) > 0.5 ? Math.sin(p.wobblePhase) * 1.5 : 0;
    const drawY = sy + wobbleY;

    ctx.save();

    // 低耐久度透明度降低 + 受击闪动（HP>0时明显闪烁本体）
    const duraAlpha = p.durability < 20 ? 0.5 + Math.sin(gameTime * 6) * 0.15 : 1;
    const hurtFlash = p.hurtTimer > 0 ? (Math.sin(p.hurtTimer * 28) > 0 ? 0.25 : 1) : 1;
    ctx.globalAlpha = duraAlpha * hurtFlash;

    // ── 钻机主体（下半部分）──
    // 主色调 #ff5500 橙红
    ctx.fillStyle = '#ff5500';
    ctx.fillRect(p.x + 2, drawY + 12, PLAYER_WIDTH - 4, 14); // 主体

    // 主体细节纹路（深灰）
    ctx.fillStyle = '#333333';
    ctx.fillRect(p.x + 3, drawY + 14, 2, 10);    // 左侧条纹
    ctx.fillRect(p.x + PLAYER_WIDTH - 5, drawY + 14, 2, 10); // 右侧条纹
    ctx.fillRect(p.x + 4, drawY + 20, PLAYER_WIDTH - 8, 2); // 横条纹

    // 履带（底部两侧）
    ctx.fillStyle = '#222222';
    ctx.fillRect(p.x, drawY + 26, 5, 4);
    ctx.fillRect(p.x + PLAYER_WIDTH - 5, drawY + 26, 5, 4);
    // 履带纹路
    ctx.fillStyle = '#444444';
    ctx.fillRect(p.x + 1, drawY + 27, 1, 2);
    ctx.fillRect(p.x + 3, drawY + 27, 1, 2);
    ctx.fillRect(p.x + PLAYER_WIDTH - 4, drawY + 27, 1, 2);
    ctx.fillRect(p.x + PLAYER_WIDTH - 2, drawY + 27, 1, 2);

    // ── 驾驶舱（上半部分）──
    ctx.fillStyle = '#333333';
    ctx.fillRect(p.x + 4, drawY + 2, PLAYER_WIDTH - 8, 12); // 舱体
    // 舱窗（亮色）
    ctx.fillStyle = '#66ccff';
    ctx.fillRect(p.x + 6, drawY + 4, PLAYER_WIDTH - 12, 6);
    // 窗框
    ctx.strokeStyle = '#333333';
    ctx.lineWidth = 1;
    ctx.strokeRect(p.x + 6, drawY + 4, PLAYER_WIDTH - 12, 6);
    // 天线
    ctx.fillStyle = '#ff5500';
    ctx.fillRect(cx - 1, drawY - 2, 2, 4);
    ctx.fillStyle = '#ff0000';
    ctx.fillRect(cx - 1, drawY - 3, 2, 2);

    // ── 钻头（底部中央）──
    ctx.save();
    ctx.translate(cx, drawY + PLAYER_HEIGHT);
    ctx.rotate((p.drillAngle * Math.PI) / 180);
    // 钻头三角形
    ctx.fillStyle = '#cccccc';
    ctx.beginPath();
    ctx.moveTo(0, 0);
    ctx.lineTo(-4, -3);
    ctx.lineTo(4, -3);
    ctx.closePath();
    ctx.fill();
    // 钻头尖端
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.moveTo(0, 2);
    ctx.lineTo(-2, -1);
    ctx.lineTo(2, -1);
    ctx.closePath();
    ctx.fill();
    // 钻头螺旋纹
    ctx.strokeStyle = '#999999';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    ctx.moveTo(-3, -2);
    ctx.lineTo(0, 1);
    ctx.lineTo(3, -2);
    ctx.stroke();
    ctx.restore();

    // 钻机发光效果
    ctx.shadowColor = 'rgba(255, 85, 0, 0.4)';
    ctx.shadowBlur = 4;
    ctx.fillStyle = 'rgba(255, 85, 0, 0.1)';
    ctx.fillRect(p.x - 2, drawY - 2, PLAYER_WIDTH + 4, PLAYER_HEIGHT + 4);
    ctx.shadowBlur = 0;

    ctx.globalAlpha = 1;
    ctx.restore();
  }

  /* ═══════════════ HUD 绘制 ═══════════════ */
  // ═══════════════ 顶部状态栏 ═══════════════
  function drawStatusBar() {
    const p = gameState.player;
    if (!p) return;

    ctx.save();
    // 固定顶部（不随相机偏移）
    
    // 1. 状态栏背景（半透明）
    ctx.fillStyle = 'rgba(14, 19, 27, 0.8)';
    ctx.fillRect(0, 0, canvas.width, 50);
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = 1;
    ctx.strokeRect(0, 0, canvas.width, 50);
    
    // 2. 关卡显示
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 16px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(`关卡 ${gameState.level}`, 15, 25);
    
    // 3. 剩余时间（带警示色）
    const timeText = `时间: ${Math.ceil(gameState.levelTimeLeft)}s`;
    ctx.fillStyle = gameState.levelTimeLeft < 10 ? '#ef4444' : '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(timeText, canvas.width / 2, 25);
    
    // 4. 钻地深度
    const currentLayer = Math.min(getCurrentLayerIndex() + 1, LAYERS_PER_LEVEL);
    const depthText = `深度: ${currentLayer}层`;
    ctx.fillStyle = '#94a3b8';
    ctx.textAlign = 'right';
    ctx.fillText(depthText, canvas.width - 15, 25);

    // 5. HP & 耐久度条（浮动在状态栏下方）
    const barX = 6;
    const barY = 54;
    const barW = 60;
    const barH = 5;

    // HP条
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(barX - 1, barY - 1, barW + 2, barH + 2);
    ctx.fillStyle = p.hp === 2 ? '#4ade80' : p.hp === 1 ? '#ffd700' : '#ff4444';
    ctx.fillRect(barX, barY, barW * (p.hp / 2), barH);
    ctx.fillStyle = '#ffffff';
    ctx.font = '7px monospace';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('HP', barX + barW + 3, barY - 1);

    // 耐久度条
    const duraY = barY + barH + 3;
    ctx.fillStyle = 'rgba(0,0,0,0.5)';
    ctx.fillRect(barX - 1, duraY - 1, barW + 2, barH + 2);
    ctx.fillStyle = p.durability > 20 ? '#00bfff' : '#ffd700';
    ctx.fillRect(barX, duraY, barW * (p.durability / 100), barH);
    ctx.fillStyle = '#ffffff';
    ctx.fillText('耐久', barX + barW + 3, duraY - 1);

    ctx.restore();

    // 浮动提示信息
    drawSpecialMaterialPrompts(ctx);
    drawToastMessages(ctx);
    drawActiveEffects(ctx, p); // 将原本的活跃道具状态补回右上角
  }

  // ═══════════════ 底部UI（道具+控制） ═══════════════
  function drawBottomUI() {
    ctx.save();
    const uiHeight = 100; // 增高到底部 100px 以容纳两排
    
    // 1. 道具栏与底部背景
    ctx.fillStyle = 'rgba(14, 19, 27, 0.8)';
    ctx.fillRect(0, canvas.height - uiHeight, canvas.width, uiHeight);
    ctx.strokeStyle = '#22c55e';
    ctx.lineWidth = 1;
    ctx.strokeRect(0, canvas.height - uiHeight, canvas.width, uiHeight);
    
    if (!gameState.props) gameState.props = { shield: 0, speed: 0, revive: 0 };
    // 2. 道具显示（护盾/加速/复活）- 放在上面一排
    const props = [
      { icon: '🛡️', type: 'shield', count: gameState.props.shield || 0 },
      { icon: '⚡', type: 'speed', count: gameState.props.speed || 0 },
      { icon: '❤️', type: 'revive', count: gameState.props.revive || 0 }
    ];
    
    props.forEach((prop, index) => {
      const x = 30 + index * 45; 
      const y = canvas.height - uiHeight + 15;
      
      // 道具背景（有道具时高亮）
      ctx.fillStyle = prop.count > 0 ? 'rgba(34, 197, 94, 0.3)' : 'rgba(148, 163, 184, 0.2)';
      ctx.beginPath();
      ctx.roundRect(x - 18, y, 36, 36, 8);
      ctx.fill();
      
      // 道具图标+数量
      ctx.fillStyle = '#ffffff';
      ctx.font = '16px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(prop.icon, x, y + 14);
      ctx.font = '12px sans-serif';
      ctx.fillText(prop.count, x + 12, y + 26);
    });
    
    // 3. 移动端控制按钮 - 左下、右下分离
    if (/Mobile|Android|iPhone/i.test(navigator.userAgent)) {
      const btnY = canvas.height - 35; // 放在更底部的一排
      
      // 左下角：左右键
      drawControlBtn(40, btnY, '⬅️', false, 48);
      drawControlBtn(100, btnY, '➡️', false, 48);
      
      // 右下角：下钻键（放大/突出显示）
      drawControlBtn(canvas.width - 45, btnY - 5, '⬇️', true, 64);
    }
    
    ctx.restore();
  }

  // 控制按钮绘制辅助函数 (重构为基于中心点和独立尺寸)
  function drawControlBtn(cx, cy, icon, isPrimary = false, size = 50) {
    const half = size / 2;
    // 按钮背景
    ctx.fillStyle = isPrimary ? '#22c55e' : 'rgba(30, 41, 59, 0.8)';
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.roundRect(cx - half, cy - half, size, size, 12);
    ctx.fill();
    ctx.stroke();
    
    // 按钮图标
    ctx.fillStyle = '#ffffff';
    ctx.font = `${size * 0.45}px sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(icon, cx, cy + 2);
  }

  // ═══════════════ 提示弹窗 ═══════════════
  function drawPopups() {
    // 1. 泥土层时间奖励提示
    if (gameState.showRewardPopup) {
      ctx.save();
      const popupX = canvas.width / 2;
      const popupY = canvas.height / 2 - 50;
      const scale = 1 + Math.sin(gameState.popupTimer * 5) * 0.1; // 呼吸缩放
      const alpha = Math.max(0, 1 - gameState.popupTimer / 2); // 2秒淡出
      
      ctx.globalAlpha = alpha;
      ctx.translate(popupX, popupY);
      ctx.scale(scale, scale);
      
      // 弹窗背景
      ctx.fillStyle = '#f59e0b';
      ctx.strokeStyle = '#ffffff';
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.roundRect(-100, -30, 200, 60, 15);
      ctx.fill();
      ctx.stroke();
      
      // 提示文字
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(`时间+10秒！`, 0, 0);
      
      ctx.restore();
      
      // 更新弹窗计时器
      gameState.popupTimer += 1 / 60;
      if (gameState.popupTimer > 2) gameState.showRewardPopup = false;
    }
    
    // 2. 通关弹窗
    if (gameState.levelCompleted) {
      ctx.save();
      ctx.fillStyle = 'rgba(14, 19, 27, 0.8)';
      ctx.fillRect(0, 0, canvas.width, canvas.height);
      
      // 通关面板
      const panelX = canvas.width / 2;
      const panelY = canvas.height / 2;
      ctx.fillStyle = '#1e293b';
      ctx.strokeStyle = '#22c55e';
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.roundRect(panelX - 120, panelY - 80, 240, 160, 20);
      ctx.fill();
      ctx.stroke();
      
      // 通关文字
      ctx.fillStyle = '#22c55e';
      ctx.font = 'bold 24px sans-serif';
      ctx.textAlign = 'center';
      ctx.fillText(`关卡${gameState.level}通关！`, panelX, panelY - 40);
      
      // 剩余时间提示
      ctx.fillStyle = '#ffffff';
      ctx.font = '16px sans-serif';
      ctx.fillText(`剩余时间: ${Math.ceil(gameState.levelTimeLeft)}s`, panelX, panelY);
      
      // 下一关按钮
      ctx.fillStyle = '#22c55e';
      ctx.beginPath();
      ctx.roundRect(panelX - 80, panelY + 20, 160, 40, 10);
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.font = '18px sans-serif';
      ctx.fillText(`进入下一关`, panelX, panelY + 45);
      
      ctx.restore();
    }
  }

  // ═══════════════ 失败界面 ═══════════════
  function drawGameOver() {
    if (!gameState.dead) return;
    
    ctx.save();
    // 半透明遮罩
    ctx.fillStyle = 'rgba(14, 19, 27, 0.9)';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    
    // 失败面板
    const panelX = canvas.width / 2;
    const panelY = canvas.height / 2;
    ctx.fillStyle = '#1e293b';
    ctx.strokeStyle = '#ef4444';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(panelX - 120, panelY - 80, 240, 160, 20);
    ctx.fill();
    ctx.stroke();
    
    // 失败文字
    ctx.fillStyle = '#ef4444';
    ctx.font = 'bold 24px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText(`闯关失败`, panelX, panelY - 40);
    
    // 失败原因
    const reason = gameState.levelTimeLeft <= 0 ? '时间耗尽' : '钻机损坏';
    ctx.fillStyle = '#ffffff';
    ctx.font = '16px sans-serif';
    ctx.fillText(`原因: ${reason}`, panelX, panelY);
    
    // 重玩按钮
    ctx.fillStyle = '#ef4444';
    ctx.beginPath();
    ctx.roundRect(panelX - 80, panelY + 20, 160, 40, 10);
    ctx.fill();
    ctx.fillStyle = '#ffffff';
    ctx.font = '18px sans-serif';
    ctx.fillText(`重新挑战`, panelX, panelY + 45);
    
    ctx.restore();
  }

  /* ═══════════════ 特殊材质提示 ═══════════════ */
  function drawSpecialMaterialPrompts(ctx) {
    const p = gameState.player;
    const pCenterX = p.x + PLAYER_WIDTH / 2;
    const pBottomY = p.y + PLAYER_HEIGHT;

    // 检查玩家附近（3格范围）的特殊材质
    const checkRange = 3;
    const baseRow = Math.floor(pBottomY / BLOCK_SIZE);
    const baseCol = Math.floor(pCenterX / BLOCK_SIZE);

    for (let dr = -1; dr <= checkRange; dr++) {
      for (let dc = -checkRange; dc <= checkRange; dc++) {
        const r = baseRow + dr;
        const c = baseCol + dc;
        const bl = getBlockAt(r, c);
        if (!bl || !bl.materialId) continue;
        const mat = getMaterialById(bl.materialId);
        if (!mat.special) continue;

        // 在特殊方块上方显示提示
        const bx = c * BLOCK_SIZE + BLOCK_SIZE / 2;
        const by = r * BLOCK_SIZE - gameState.cameraY - 8;

        ctx.save();
        ctx.globalAlpha = 0.85;
        ctx.fillStyle = '#ffffff';
        ctx.font = 'bold 7px "Rajdhani", sans-serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';

        let hint = '';
        if (mat.id === 'hardrock') {
          hint = hasEffect(p, 'armor_drill') || hasEffect(p, 'super_drill') ? '' : '需破甲钻头';
        } else if (mat.id === 'alloy') {
          hint = hasEffect(p, 'super_drill') ? '' : '需超级钻头';
        } else if (mat.id === 'adamantium') {
          hint = '坚不可摧';
        }

        if (hint) {
          // 背景
          const tw = ctx.measureText(hint).width;
          ctx.fillStyle = 'rgba(0,0,0,0.7)';
          ctx.fillRect(bx - tw / 2 - 3, by - 10, tw + 6, 12);
          ctx.fillStyle = '#ffcc00';
          ctx.fillText(hint, bx, by);
        }
        ctx.restore();
      }
    }
  }

  /* ═══════════════ 主绘制 ═══════════════ */
  function draw() {
    const shakeX = screenShake > 0 ? (Math.random() - 0.5) * 4 : 0;
    const shakeY = screenShake > 0 ? (Math.random() - 0.5) * 4 : 0;
    ctx.save();
    ctx.translate(shakeX, shakeY);

    // 绘制背景
    ctx.fillStyle = '#0a0e17';
    ctx.fillRect(-10, -10, canvas.width + 20, canvas.height + 20);

    const cam = gameState.cameraY;

    // 绘制地表和天空（如果相机在顶部）
    if (cam < 250) {
      // 计算地表透明度，随深度增加渐隐
      const surfaceAlpha = Math.max(0, 1 - cam / 250);

      ctx.save();
      ctx.globalAlpha = surfaceAlpha;

      // 天空
      ctx.fillStyle = '#1e293b';
      ctx.fillRect(0, -200 - cam, canvas.width, 200);

      // 远景地平线
      ctx.fillStyle = '#111827';
      ctx.fillRect(0, -40 - cam, canvas.width, 40);

      // 地面草坪层渲染 (增加洞口判定)
      for (let i = 0; i < COLS; i++) {
        const bx = i * BLOCK_SIZE;
        const by = -6 - cam;

        if (gameState.surfaceHoles && gameState.surfaceHoles[i]) {
          // 渲染洞口：绘制深色阴影表示洞口内部，并在两侧边缘绘制土堆
          ctx.fillStyle = 'rgba(0, 0, 0, 0.4)';
          ctx.fillRect(bx, by, BLOCK_SIZE, 6);

          // 绘制堆土 (Dirt Piles)
          ctx.fillStyle = '#78350f'; // 深棕色泥土
          // 左侧土堆
          ctx.beginPath();
          ctx.moveTo(bx - 4, by + 6);
          ctx.lineTo(bx + 4, by + 6);
          ctx.lineTo(bx, by);
          ctx.fill();
          // 右侧土堆
          ctx.beginPath();
          ctx.moveTo(bx + BLOCK_SIZE - 4, by + 6);
          ctx.lineTo(bx + BLOCK_SIZE + 4, by + 6);
          ctx.lineTo(bx + BLOCK_SIZE, by);
          ctx.fill();
        } else {
          // 渲染正常草坪
          ctx.fillStyle = '#22c55e'; // 亮绿色草皮
          ctx.fillRect(bx, by, BLOCK_SIZE, 6);

          // 草坪细节
          ctx.fillStyle = '#16a34a'; // 深绿色细节
          ctx.fillRect(bx, by, 8, 3);
          ctx.fillRect(bx + 12, by + 2, 6, 2);
        }
      }
      ctx.restore();
    }

    const startLayer = Math.floor(Math.max(0, cam / BLOCK_SIZE));
    const endLayer = Math.min(startLayer + ROWS_VISIBLE + 2, gameState.layers.length);

    for (let layer = startLayer; layer < endLayer; layer++) {
      const row = gameState.layers[layer];
      if (!row) continue;
      const by = layer * BLOCK_SIZE;
      for (let c = 0; c < row.length; c++) {
        drawBlock(ctx, row[c], c * BLOCK_SIZE, by, cam);
      }
    }

    const now = performance.now();
    gameState.fallingBlocks.forEach(fb => {
      let fx = fb.x;
      let fy = fb.y;
      if (fb.delay > 0) {
        const t = 1 - Math.max(0, Math.min(1, fb.delay / FALLING_BLOCK_DELAY));
        const wobble = Math.sin(now / 80 + fx * 0.15) * 2.5 * t;
        fx += wobble;
        fy -= 2 * t;
      }
      drawBlock(ctx, { materialId: fb.materialId, hitsLeft: fb.hitsLeft, maxHits: fb.maxHits }, fx, fy, cam);
    });

    // 场景道具
    drawPowerupItems(ctx, cam);
    drawRewardItems(ctx, cam);

    gameState.particles.draw(ctx, cam);
    drawPlayer(ctx, cam);

    // HUD（不受相机影响）
    ctx.restore();
    drawStatusBar();
    drawBottomUI();
    drawPopups();
    drawGameOver();
  }

  /* ═══════════════ 游戏循环 ═══════════════ */
  let lastTime = performance.now();
  function gameLoop(now) {
    const dt = (now - lastTime) / 1000;
    lastTime = now;
    update(dt);
    draw();
    requestAnimationFrame(gameLoop);
  }

  init();
})();
