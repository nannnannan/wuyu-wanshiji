# 《五域万世纪》前端画稿

两张新画由内置 imagegen 生成。标题、印章、题字和交互控件在前端单独绘制，画中人物只作卷首意象。两张 WebP 随应用保存在本机。

| 画稿 | 尺寸 | 文件 | 用途 |
| --- | --- | --- | --- |
| 昆仑 | 1672 × 941 | [kunlun.webp](./public/art/kunlun.webp) | 卷首、天碑与岁序 |
| 暗流 | 1942 × 809 | [storm.webp](./public/art/storm.webp) | 危机卷宗与心境 |

原有舆图和二十幅人物画未改。小像取 [mini](./public/art/mini/) 下同名的 480 像素宽 WebP，按原画等比缩小，保留同一套焦点坐标。替换项目自带立绘时请同步更新小像。也可以在 `apps/web/portraits/` 用完整人物编号作为文件名放入自定义图片，这个插槽优先于内置大小图。改图后重新构建即可。

标题与人物书法沿用本地字形，授权文件随 [fonts](./public/fonts/) 分发。正文横排参考 [W3C 中文排版需求](https://www.w3.org/TR/clreq/)，用严格行首行尾禁则和设备中文字体。青绿山水的留白沿用总设计案中已有的美术研究，未引入馆藏图或第三方托管资源。

## 昆仑画稿提示词

```text
Use case: stylized-concept. Original full bleed 16:9 widescreen cover painting, background art alone for an exquisite Chinese xianxia literary game. No typography at all.
Dawn breaks over a sea of liquid clouds and a vast, otherworldly jade mountain range. A SINGLE small adult Daoist immortal in a flowing ivory layered hanfu, black hair tied up with a long flying vermilion silk scarf, stands seen from behind, in full figure on the end of a rugged crag around 68% from the left, 70% down the frame. He gazes across a chasm towards a magnificent impossibly high and narrow peak on the right, where an elaborate golden-roofed Chinese immortal palace cascades down steep malachite cliffs with threadlike waterfalls vanishing into fog. An elegant, large, round vermilion-orange rising sun behind drifting thin gilded clouds just to the left of that highest peak. A few exquisitely drawn cranes in flight. Delicate twisting ancient pine on far right, brilliant fiery red autumn maple leaves riding the wind. Tiny human, enormous world, a call to adventure.
Critical composition: an asymmetrical Song dynasty Chinese shanshui handscroll. Strong, detailed and rich in contrast on the RIGHT half, diffuse airy mist on the LEFT. Keep the entire left 42% pale warm ivory rice paper negative space with very faint translucent layers of soft blue distant mountain silhouettes and wisps of gilded mist curling in near bottom, ready for dark calligraphy to be added afterwards. No high contrast objects on the left. The scene flows seamlessly all the way across. 
Medium: breathtaking, intricately hand painted contemporary guofeng concept art with traditional ink wash, mineral pigment azurite and malachite, clear graphic shapes, textured dry brush edges, antique gold lines tracing crags, atmospheric depth, luminous peach-white light and mist against deep ink blue-teal mountain shadows, tiny red accents. Elegant, restrained and dramatic. No photorealism, no 3D render, no border, no panel, no UI, no characters or text or seals or signature or watermark.
```

## 暗流画稿提示词

```text
Use case: stylized-concept. A second atmospheric illustration for an original Chinese xianxia literary game's "world in peril" folio. Ultra-wide horizontal landscape panorama (2.4:1). Art only. Exquisite Song Dynasty Chinese ink wash on warm cream xuan paper with miniature crags and golden hairline contour highlights. In the lower right a lone wind blown ancient pine on a precarious high mountain shelf with a tiny old Song dynasty watchtower and long faded vermilion pennants. A sharply graphic lacquer-red eclipsed sun with a black moon and flaring vermilion crescent at 78% from the left, 40% from the top. A gathering storm of sweeping calligraphic grey-black ink, scarlet streaks, fragments of maple leaves and a few distant black birds wheel over a wave of mist around the mountain. A deep gorge almost lost in white mist; muted layers of blue charcoal serrated mountains recede to the left. The ground near bottom edge is dark, with classic expressive brush texture. Left 55% and most of the top edge should dissolve into pale ivory paper, so the image can blend into a light paper page, no single stark boundary. Drama concentrated entirely at far right. Beautiful and foreboding, restrained, poetic. Rich ink blacks, dull warm gold lines and a single vibrant vermilion accent color. No people, no violence, no blood, no typography or writing of any kind, no seals, no marks, no signature, no frame, no UI, no 3D, no photorealism.
```
