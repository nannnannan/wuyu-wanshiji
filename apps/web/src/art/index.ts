// Build the URL index from place paintings alone. The browser requests an image only when shown.
const files = import.meta.glob<string>(
  '../../../../assets/cg/places/*.jpg',
  { eager: true, import: 'default', query: '?url' },
);
const scenes = new Map(Object.entries(files).map(([path, url]) => [path.split('/').at(-1)?.replace(/\.jpg$/u, ''), url]));
const localViews: Record<string, string> = {
  baihong_city: 'baihong_south_tower_clinic_lane',
  qingxi_book_city: 'qingxi_woodblock_carving_lane',
  canglan_immortal_city: 'yefang_moon_teahouse_quay',
  yaoguang_tianchi_cheng: 'yaoguang_nancheng_jiyin',
  qiandeng_shiku_shoudengxiang: 'qiandeng_shouye_chaliao',
  qingluan_baiyao_city: 'qingluan_cloud_post_hall',
  cuijiang_terraced_waterlanes: 'cuijiang_rapid_raft_ferry',
};
const regionViews: Record<string, string> = {
  dongcang: 'wild_dongcang_qingxiao_jade_falls', xihuang: 'wangxing_zhen_yeshi',
  nanman: 'jiuge_song_city', beihai: 'hanmei_ancient_plum_grove', zhongtian: 'qingxiao_debate_cloud_isle',
};

export function sceneArt(locationId: string | null, region: string): string {
  const place = locationId?.split('.').at(-1) ?? '';
  return scenes.get(place) ?? scenes.get(localViews[place]) ?? scenes.get(regionViews[region]) ?? '/art/atlas.webp';
}

// The optional public/portraits slot takes a full lore id. Only the current character can supply a portrait.
const paintings: Record<string, [string, number, number]> = {
  'npc.dongcang.gu_yanran': ['gu_yanran', 68, 31],
  'npc.xihuang.song_zhaoyue': ['song_zhaoyue', 65, 28],
  'npc.nanman.yun_shuyao': ['yun_shuyao', 64, 27],
  'npc.beihai.ye_xueyin': ['ye_xueyin', 68, 32],
  'npc.dongcang.shen_qingzhu': ['shen_qingzhu', 66, 32],
  'npc.xihuang.tang_xinyue': ['tang_xinyue', 68, 30],
  'npc.nanman.miao_lingxi': ['miao_lingxi', 69, 30],
  'npc.beihai.gu_hanyi': ['gu_hanyi', 70, 31],
  'npc.dongcang.jiang_yingxue': ['jiang_yingxue', 68, 31],
  'npc.xihuang.m0_p2_44': ['jiao_duanxiang', 68, 31],
  'npc.nanman.m0_p3_18': ['liao_jingchu', 68, 31],
  'npc.beihai.m0_p4_09': ['wanyan_xueji', 68, 31],
  'npc.dongcang.wen_feiyan': ['wen_feiyan', 68, 31],
  'npc.xihuang.luo_ningxue': ['luo_ningxue', 68, 31],
  'npc.nanman.bai_zhixian': ['bai_zhixian', 68, 31],
  'npc.beihai.m0_p4_10': ['murong_zhenguan', 68, 31],
  'npc.dongcang.su_ciyue': ['su_ciyue', 68, 31],
  'npc.xihuang.lu_danxia': ['lu_danxia', 68, 31],
  'npc.nanman.yan_honglian': ['yan_honglian', 68, 31],
  'npc.beihai.xiao_mingzhu': ['xiao_mingzhu', 68, 31],
};

const local = import.meta.glob<string>('../../portraits/*.{webp,jpg,png}', { eager: true, import: 'default', query: '?url' });
export function portrait(id: string) {
  const slot = Object.entries(local).find(([file]) => file.slice(file.lastIndexOf('/') + 1, file.lastIndexOf('.')) === id);
  if (slot) return { src: slot[1], x: 50, y: 28, custom: true };
  const art = paintings[id];
  if (!art) return null;
  return { src: '/art/' + art[0] + '.webp', small: '/art/mini/' + art[0] + '.webp',
    x: art[1], y: art[2], custom: false };
}
