/**
 * 钻机强化道具系统
 * 道具在砖块破碎时按概率掉落，玩家碰触拾取生效
 *
 * 掉落概率 (dropRate): 基础概率，材质硬度越高稀有道具概率越大
 * duration: 0 = 永久效果，>0 = 限时秒数
 */

// ── 可调参数 ──
const POWERUP_DISAPPEAR_TIME = 15;  // 道具存在时间（秒），超过此时间自动消失
const POWERUP_PICKUP_RADIUS = 15;   // 拾取判定半径（px），缩小半径要求玩家必须触碰

const POWERUPS = [
  {
    id: 'durability_restore',
    name: '耐久恢复剂',
    color: '#32cd32',
    icon: '+',
    dropRate: 0.05,       // 掉落概率下调至 5%
    duration: 0,
    desc: '耐久度恢复至100',
  },
  {
    id: 'speed_boost',
    name: '速度强化剂',
    color: '#ffd700',
    icon: '⚡',
    dropRate: 0.04,       // 掉落概率下调至 4%
    duration: 10,         // 持续时间减至 10s
    desc: '移动速度+3，加速度+0.05',
  },
  {
    id: 'armor_drill',
    name: '破甲钻头',
    color: '#ff4500',
    icon: '⛏',
    dropRate: 0.03,       // 掉落概率下调至 3%
    duration: 10,         // 持续时间减至 10s
    desc: '钻碎次数减半，耐久消耗-20%',
  },
  {
    id: 'health_kit',
    name: '修理包',
    color: '#ff69b4',
    icon: '♥',
    dropRate: 0.02,       // 掉落概率下调至 2%
    duration: 0,
    desc: '恢复满生存次数(2次)',
  },
  {
    id: 'shield',
    name: '无敌护盾',
    color: '#00bfff',
    icon: '🛡',
    dropRate: 0.015,      // 掉落概率下调至 1.5%
    duration: 5,          // 持续时间减至 5s
    desc: '抵挡1次砸击并补满生存次数',
  },
  {
    id: 'super_drill',
    name: '超级钻头',
    color: '#ff1493',
    icon: '★',
    dropRate: 0.005,      // 掉落概率下调至 0.5%
    duration: 5,          // 为平衡起见，也减至 5s
    desc: '所有材质1次碎，速度+5，耐久不减',
  },
];

/**
 * 场景中的活跃道具列表（尚未被拾取的）
 */
let activePowerupItems = [];

/**
 * 屏幕提示消息队列
 */
let toastMessages = [];

/**
 * 根据材质硬度决定是否掉落道具及掉落哪一种
 * @param {number} x 方块中心x
 * @param {number} y 方块中心y
 * @param {string} materialId 被破碎的材质ID
 * @param {boolean} isSpecial 是否为特殊材质（掉落概率×2.5）
 */
function tryDropPowerup(x, y, materialId, isSpecial, activeEffects = []) {
  // 材质硬度系数：硬度越高，稀有道具概率越大
  const mat = getMaterialById(materialId);
  const matIndex = MATERIALS.indexOf(mat);
  const hardnessMultiplier = matIndex >= 0 ? 1 + matIndex * 0.4 : 1;
  const specialMultiplier = isSpecial ? 1.5 : 1; // 稀有倍率从 2.5 下调至 1.5

  // 逐个道具判定掉落（独立概率，仅掉1个或不掉）
  let candidates = [];
  for (const pu of POWERUPS) {
    // 如果玩家当前已激活该效果，则不参与本次掉落判定
    if (activeEffects.some(e => e.id === pu.id)) continue;

    const adjustedRate = pu.dropRate * hardnessMultiplier * specialMultiplier;
    if (Math.random() < adjustedRate) {
      candidates.push(pu);
    }
  }

  if (candidates.length === 0) return;

  // 多个命中时取最稀有的那个（dropRate最低 = 最稀有）
  candidates.sort((a, b) => a.dropRate - b.dropRate);
  const chosen = candidates[0];

  activePowerupItems.push({
    id: chosen.id,
    x: x,
    y: y,
    baseY: y,
    color: chosen.color,
    icon: chosen.icon,
    name: chosen.name,
    desc: chosen.desc,
    duration: chosen.duration,
    phase: Math.random() * Math.PI * 2,   // 浮动相位
    age: 0,
  });
}

/**
 * 更新场景中的道具动画 + 过期清理
 */
function updatePowerupItems(dt) {
  for (const item of activePowerupItems) {
    item.age += dt;
    item.phase += dt * Math.PI * 2;  // 1秒一个周期
    item.y = item.baseY + Math.sin(item.phase) * 2;  // ±2px浮动
  }
  // 道具超时消失（即将消失时闪烁提示）
  activePowerupItems = activePowerupItems.filter(item => item.age < POWERUP_DISAPPEAR_TIME);

  // 更新提示消息
  toastMessages = toastMessages.filter(t => {
    t.age += dt;
    return t.age < 2.5;
  });
}

/**
 * 绘制场景中悬浮的道具
 */
function drawPowerupItems(ctx, cameraY) {
  for (const item of activePowerupItems) {
    const sx = item.x - 6;
    const sy = item.y - 6 - cameraY;
    if (sy < -20 || sy > ctx.canvas.height + 20) continue;

    // 即将消失时闪烁（最后3秒）
    const timeLeft = POWERUP_DISAPPEAR_TIME - item.age;
    if (timeLeft < 3 && Math.sin(item.age * 12) < 0) continue; // 快速闪烁跳过绘制

    // 发光底色
    ctx.save();
    const glowAlpha = timeLeft < 3 ? 0.5 + Math.sin(item.phase * 4) * 0.3 : 0.3 + Math.sin(item.phase * 2) * 0.15;
    ctx.globalAlpha = glowAlpha;
    ctx.fillStyle = item.color;
    ctx.beginPath();
    ctx.arc(item.x, sy + 6, 10, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // 彩色方块 12×12
    ctx.fillStyle = item.color;
    ctx.fillRect(sx, sy, 12, 12);

    // 边框
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 1;
    ctx.strokeRect(sx, sy, 12, 12);

    // 简易图标文字
    ctx.fillStyle = '#ffffff';
    ctx.font = 'bold 8px monospace';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(item.icon, item.x, sy + 6);
  }
}

/**
 * 检测玩家拾取道具
 * @param {object} player 游戏玩家对象
 * @param {object} particles 粒子系统
 * @returns {Array} 拾取到的道具列表
 */
function checkPowerupPickup(player, particles, pw, ph) {
  const picked = [];
  activePowerupItems = activePowerupItems.filter(item => {
    const dx = (item.x) - (player.x + pw / 2);
    const dy = (item.y) - (player.y + ph / 2);
    const dist = Math.sqrt(dx * dx + dy * dy);

    if (dist < POWERUP_PICKUP_RADIUS) {
      picked.push(item);

      // 拾取粒子爆炸（8颗粒子）
      if (particles) {
        for (let i = 0; i < 8; i++) {
          const angle = (Math.PI * 2 / 8) * i;
          const speed = 60 + Math.random() * 40;
          particles.sparks.push(new Spark(
            item.x, item.y,
            Math.cos(angle) * speed,
            Math.sin(angle) * speed,
            item.color,
            0.4
          ));
        }
      }

      // 提示消息
      let msg = `获得${item.name}！`;
      if (item.duration > 0) msg += ` 持续${item.duration}秒`;
      toastMessages.push({ text: msg, color: item.color, age: 0 });

      AudioManager.play('pickup'); // 播放拾取音效
      return false; // 移除
    }
    return true;
  });

  return picked;
}

/**
 * 应用道具效果到玩家
 */
function applyPowerupEffect(player, item) {
  switch (item.id) {
    case 'durability_restore':
      player.durability = 100;
      break;

    case 'health_kit':
      player.hp = 2;
      break;

    case 'speed_boost':
      addTimedEffect(player, {
        id: 'speed_boost',
        duration: item.duration,
        remaining: item.duration,
        speedBonus: 3,
        accelBonus: 0.05,
      });
      break;

    case 'armor_drill':
      addTimedEffect(player, {
        id: 'armor_drill',
        duration: item.duration,
        remaining: item.duration,
        hitsReduction: 0.5,       // 钻碎次数×0.5
        duraCostReduction: 0.2,   // 耐久消耗-20%
      });
      break;

    case 'shield':
      addTimedEffect(player, {
        id: 'shield',
        duration: item.duration,
        remaining: item.duration,
        invincible: true,
        duraCostReduction: 0.5,
      });
      break;

    case 'super_drill':
      addTimedEffect(player, {
        id: 'super_drill',
        duration: item.duration,
        remaining: item.duration,
        superDrill: true,
        speedBonus: 5,
        noDuraCost: true,
      });
      break;
  }
}

/**
 * 添加限时效果，相同ID叠加持续时间
 */
function addTimedEffect(player, effect) {
  const existing = player.activeEffects.find(e => e.id === effect.id);
  if (existing) {
    existing.remaining += effect.duration;
  } else {
    player.activeEffects.push(effect);
  }
}

/**
 * 更新玩家身上的限时效果，过期后移除
 */
function updatePlayerEffects(player, dt) {
  player.activeEffects = player.activeEffects.filter(e => {
    e.remaining -= dt;
    return e.remaining > 0;
  });
}

/**
 * 查询玩家是否持有某个道具效果
 */
function hasEffect(player, effectId) {
  return player.activeEffects.some(e => e.id === effectId);
}

/**
 * 获取玩家当前有效的最大速度（含加成）
 */
function getEffectiveMaxSpeed(player) {
  let speed = player.baseMaxSpeed;
  for (const e of player.activeEffects) {
    if (e.speedBonus) speed += e.speedBonus;
  }
  return speed;
}

/**
 * 获取玩家当前加速度（含加成）
 */
function getEffectiveAccel(player) {
  let accel = player.baseAccel;
  for (const e of player.activeEffects) {
    if (e.accelBonus) accel += e.accelBonus;
  }
  return accel;
}

/**
 * 获取有效钻碎次数
 */
function getEffectiveHits(player, baseHits) {
  if (hasEffect(player, 'super_drill')) return 1;
  let hits = baseHits;
  for (const e of player.activeEffects) {
    if (e.hitsReduction) hits = Math.floor(hits * e.hitsReduction);
  }
  return Math.max(1, hits);
}

/**
 * 获取耐久消耗系数（1.0=正常，0=不消耗）
 */
function getDuraCostMultiplier(player) {
  if (hasEffect(player, 'super_drill')) return 0;
  let mult = 1;
  for (const e of player.activeEffects) {
    if (e.duraCostReduction) mult -= e.duraCostReduction;
  }
  return Math.max(0, mult);
}

/**
 * 绘制屏幕提示消息
 */
function drawToastMessages(ctx) {
  const startY = 50; // 避开顶部状态栏
  for (let i = 0; i < toastMessages.length; i++) {
    const t = toastMessages[i];
    const alpha = t.age < 0.3 ? t.age / 0.3 : t.age > 2 ? (2.5 - t.age) / 0.5 : 1;
    ctx.save();
    ctx.globalAlpha = Math.max(0, alpha);
    ctx.fillStyle = t.color;
    ctx.font = 'bold 11px "Rajdhani", sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText(t.text, ctx.canvas.width / 2, startY + i * 16);
    ctx.restore();
  }
}

/**
 * 绘制活跃效果计时器（右上角）
 */
function drawActiveEffects(ctx, player) {
  const x = ctx.canvas.width - 8;
  let y = 8;
  ctx.save();
  ctx.textAlign = 'right';
  ctx.textBaseline = 'top';
  ctx.font = '9px "Rajdhani", sans-serif';

  for (const e of player.activeEffects) {
    const pu = POWERUPS.find(p => p.id === e.id);
    if (!pu) continue;
    const secs = Math.ceil(e.remaining);
    ctx.fillStyle = pu.color;
    ctx.globalAlpha = 0.9;
    ctx.fillText(`${pu.icon} ${pu.name} ${secs}s`, x, y);
    y += 13;
  }
  ctx.restore();
}
