/**
 * 钻碎火花与粒子系统。
 * 负责渲染和管理游戏中所有的粒子特效：
 * 包含：方块破碎的普通火花、重型突破的大规模火花、以及拾取道具时的粒子爆炸效果。
 */
/**
 * 单个火花粒子类
 */
class Spark {
  /**
   * 构造一个新的火花粒子
   * @param {number} x - 粒子的初始 X 坐标
   * @param {number} y - 粒子的初始 Y 坐标
   * @param {number} vx - 粒子的初始水平速度（X轴）
   * @param {number} vy - 粒子的初始垂直速度（Y轴）
   * @param {string} color - 粒子的颜色
   * @param {number} life - 粒子的生命周期（秒），默认0.4秒
   */
  constructor(x, y, vx, vy, color, life = 0.4) {
    this.x = x;
    this.y = y;
    this.vx = vx;
    this.vy = vy;
    this.color = color;
    this.life = life;
    this.maxLife = life;
    this.size = 1 + Math.random() * 2; // 随机粒子大小：1到3像素
  }

  /**
   * 按帧更新粒子的状态（位置、速度、生命周期）
   * @param {number} dt - 两帧之间经过的时间（deltaTime），以秒为单位
   */
  update(dt) {
    this.x += this.vx * dt;      // 更新水平位置
    this.y += this.vy * dt;      // 更新垂直位置
    this.vy += 120 * dt;         // 施加重力，让粒子呈现抛物线下落效果
    this.life -= dt;             // 扣减生命周期
  }

  /**
   * 渲染粒子到画布上
   * @param {CanvasRenderingContext2D} ctx - 画布渲染上下文
   * @param {number} cameraY - 当前摄像机的 Y 坐标（用于计算粒子的屏幕相对位置）
   */
  draw(ctx, cameraY) {
    const screenY = this.y - cameraY;
    // 如果粒子完全在屏幕可视范围外，则跳过绘制以节省性能
    if (screenY < -10 || screenY > ctx.canvas.height + 10) return;

    // 根据剩余的生命周期计算粒子的不透明度（逐渐变淡消失）
    const alpha = Math.max(0, this.life / this.maxLife);
    ctx.save();
    ctx.globalAlpha = alpha;
    ctx.fillStyle = this.color;
    ctx.beginPath();
    ctx.arc(this.x, screenY, this.size, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }
}

/**
 * 粒子系统管理器，负责统一管理和调度所有的粒子生成、更新与绘制
 */
class ParticleSystem {
  constructor() {
    /** @type {Spark[]} - 当前存活的粒子数组 */
    this.sparks = [];
  }

  /**
   * 生成一组朝着扇形方向随机喷射的火花
   * @param {number} cx - 爆炸中心的 X 坐标
   * @param {number} cy - 爆炸中心的 Y 坐标
   * @param {number} count - 想要生成的粒子数量
   * @param {string} baseColor - 火花的主色调
   */
  emitSparks(cx, cy, count, baseColor = '#ffaa44') {
    const colors = [baseColor, '#ffdd66', '#ff8844', '#ffffff'];
    for (let i = 0; i < count; i++) {
      const angle = (Math.PI * 0.5) + (Math.random() - 0.5) * Math.PI * 0.6;
      const speed = 40 + Math.random() * 80;
      const vx = Math.cos(angle) * speed * (Math.random() > 0.5 ? 1 : -1);
      const vy = -Math.abs(Math.sin(angle) * speed) - 20;
      this.sparks.push(new Spark(
        cx + (Math.random() - 0.5) * 8,
        cy,
        vx,
        vy,
        colors[Math.floor(Math.random() * colors.length)],
        0.25 + Math.random() * 0.2
      ));
    }
  }

  /**
   * 方块被普通钻碎时触发的粒子效果
   * 会同时生成基础颜色火花和特定的四色火花
   * @param {number} x - 方块中心 X 坐标
   * @param {number} y - 方块中心 Y 坐标
   * @param {object} mat - 被打破的方块的材质对象（用于取色）
   */
  emitBlockBreak(x, y, mat) {
    // 根据随机数生成 10 到 17 个基本火花
    const count = 10 + Math.floor(Math.random() * 8);
    // 使用方块的亮色作为主色调，如果没有则使用基础颜色
    this.emitSparks(x, y, count, mat.light || mat.color);

    // 额外生成4个带有特定颜色的较大火花，增加层次感
    for (let i = 0; i < 4; i++) {
      this.sparks.push(new Spark(
        x + (Math.random() - 0.5) * 10,
        y,
        (Math.random() - 0.5) * 160,
        -60 - Math.random() * 80,
        ['#ffaa44', '#ff6644', '#ffdd88', '#ffffff'][i % 4],
        0.2 + Math.random() * 0.25
      ));
    }
  }

  /**
   * 特殊材质（如合金钢、硬化岩石）被突破时触发的强化版粒子效果
   * 会产生更密集的火花与灰色的"大碎片"爆炸效果
   * @param {number} x - 爆炸中心 X 坐标
   * @param {number} y - 爆炸中心 Y 坐标
   */
  emitBreakthroughSparks(x, y) {
    const colors = ['#ff4400', '#ff8800', '#ffcc00', '#ffffff', '#ffeeaa'];
    for (let i = 0; i < 24; i++) {
      const angle = (Math.PI * 2 / 24) * i + (Math.random() - 0.5) * 0.3;
      const speed = 80 + Math.random() * 120;
      this.sparks.push(new Spark(
        x + (Math.random() - 0.5) * 6,
        y + (Math.random() - 0.5) * 6,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed - 40,
        colors[Math.floor(Math.random() * colors.length)],
        0.35 + Math.random() * 0.25
      ));
    }
    // 大碎片
    for (let i = 0; i < 6; i++) {
      this.sparks.push(new Spark(
        x, y,
        (Math.random() - 0.5) * 200,
        -100 - Math.random() * 100,
        '#888888',
        0.4 + Math.random() * 0.3
      ));
    }
  }

  /**
   * 重型破碎动画（比普通破碎更壮观）
   */
  emitHeavyBreak(x, y, mat) {
    this.emitBlockBreak(x, y, mat);
    this.emitBreakthroughSparks(x, y);
  }

  /**
   * 拾取时的粒子爆炸（8颗向四周扩散）
   */
  emitPickupBurst(x, y, color) {
    for (let i = 0; i < 8; i++) {
      const angle = (Math.PI * 2 / 8) * i;
      const speed = 60 + Math.random() * 40;
      this.sparks.push(new Spark(
        x, y,
        Math.cos(angle) * speed,
        Math.sin(angle) * speed,
        color,
        0.4
      ));
    }
  }

  update(dt) {
    this.sparks = this.sparks.filter(s => {
      s.update(dt);
      return s.life > 0;
    });
  }

  draw(ctx, cameraY) {
    this.sparks.forEach(s => s.draw(ctx, cameraY));
  }
}
