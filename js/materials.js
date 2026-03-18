/**
 * 材质定义配置表：包含了游戏中所有会出现的方块材质。
 * 定义了材质的颜色、名称、需要钻的次数、纹理风格等。
 * 注意：特殊的材质（special为true）不参与常规关卡的随机生成权重计算，
 * 它们有独立的生成逻辑，并且需要特定的道具才能被打破。
 */
const MATERIALS = [
  {
    id: 'dirt',
    name: '泥土层',
    hits: 1,
    color: '#8b5a2b',
    dark: '#5a3518',
    light: '#c98a4a',
  },
  {
    id: 'sand',
    name: '沙砾层',
    hits: 1,
    color: '#d9b45b',
    dark: '#a37c2f',
    light: '#f1d892',
  },
  {
    id: 'adamantium',
    name: '金刚石层',
    hits: 25,               // 极为坚硬，需要钻25次
    color: '#1a1a1a',       // 极黑
    dark: '#050505',
    light: '#333333',
    special: false,         // 改为常规材质，使普通钻头也能突破（但很慢）
    duraCostPerHit: 2.0,    // 每次钻击消耗2点耐久，25次共下掉50%耐久
  },
  {
    id: 'stone',
    name: '岩石层',
    hits: 2,
    color: '#5f6c80',
    dark: '#394150',
    light: '#8fa0b8',
  },
  {
    id: 'iron',
    name: '铁矿脉',
    hits: 3,
    color: '#8a3b26',
    dark: '#4a1f13',
    light: '#d26b43',
  },
  {
    id: 'crystal',
    name: '蓝晶矿',
    hits: 4,
    color: '#25a4ff',
    dark: '#1561a8',
    light: '#7fd2ff',
  },
  {
    id: 'diamond',
    name: '深层钻石',
    hits: 5,
    color: '#6e4bff',
    dark: '#36207d',
    light: '#c0b9ff',
  },
];

/**
 * 特殊材质定义表 — 这些材质不参与常规地形的生成权重，会在特定深度作为障碍或特殊资源生成。
 * @property {string} id - 材质唯一标识
 * @property {string} name - 材质显示名称
 * @property {number} hits - 持有对应道具时需要钻击的次数
 * @property {string} color - 基础颜色
 * @property {string} dark - 阴影/暗部颜色
 * @property {string} light - 高光/亮部颜色
 * @property {boolean} special - 是否为特殊材质标记（必须为true）
 * @property {string[]} requiredTools - 能够突破该材质所需持有的道具ID列表（如破甲钻头、超级钻头）
 * @property {number} hitsWithTool - （废弃/同hits）持有道具时需要钻击的次数
 * @property {number} duraCostNoTool - 无道具钻击时，虽然无法击碎，但仍会消耗的耐久值惩罚
 * @property {number[][]} depthRanges - 生成该特殊材质的深度区间数组，格式为[[起始层, 结束层], ...]，每2米=1层
 * @property {number} maxPerRegion - 每个深度区间内最多生成的方块数量
 */
const SPECIAL_MATERIALS = [
  {
    id: 'hardrock',
    name: '硬化岩石',
    hits: 3,                // 持有破甲/超级钻头时需钻3次
    color: '#5a5a5a',
    dark: '#3a3a3a',
    light: '#8a8a8a',
    special: true,
    requiredTools: ['armor_drill', 'super_drill'],   // 破甲钻头或超级钻头
    duraCostNoTool: 0,      // 无道具钻击不消耗耐久
    // 生成深度区间（层索引），每2米=1层
    depthRanges: [[60, 90], [130, 160]],   // 120-180m, 260-320m
    maxPerRegion: 3,
  },
  {
    id: 'alloy',
    name: '合金钢板',
    hits: 1,                // 仅超级钻头可突破，1次
    color: '#444444',
    dark: '#2a2a2a',
    light: '#777777',
    special: true,
    requiredTools: ['super_drill'],                   // 仅超级钻头
    duraCostNoTool: 1,      // 无道具钻击消耗1点耐久
    depthRanges: [[100, 125], [175, 200]],   // 200-250m, 350m+
    maxPerRegion: 2,
  },
];

// 合并全部材质（用于统一的ID查找）
const ALL_MATERIALS = MATERIALS.concat(SPECIAL_MATERIALS);

/**
 * 根据材质ID获取对应的材质配置对象
 * @param {string} id - 需要查找的材质的唯一ID
 * @returns {object} 找到的材质对象，如果未找到则默认返回 dirt (泥土) 材质
 */
function getMaterialById(id) {
  return ALL_MATERIALS.find(m => m.id === id) || MATERIALS[0];
}

/**
 * 根据各材质的权重配置，随机获取一个常规材质的ID
 * 用于关卡生成时决定每个方块的种类
 * @param {number[]} weights - 对应 MATERIALS 数组中各种材质的生成概率权重（不包含 SPECIAL_MATERIALS）
 * @returns {string} 随机选中的材质的ID
 */
function getRandomMaterialId(weights) {
  // 仅从常规材质中随机（专门排除了特殊材质，确保它们不参与普通环境的生成）
  if (!weights || weights.length !== MATERIALS.length) {
    const i = Math.floor(Math.random() * MATERIALS.length);
    return MATERIALS[i].id;
  }

  // 计算总权重进行随机抽取
  let total = 0;
  for (const w of weights) total += w;
  let r = Math.random() * total;

  // 遍历权重区间，判断随机数落在哪一个材质的区间内
  for (let i = 0; i < MATERIALS.length; i++) {
    r -= weights[i];
    if (r <= 0) return MATERIALS[i].id;
  }

  // 兜底返回最底层的材质（以防浮点数误差）
  return MATERIALS[MATERIALS.length - 1].id;
}
