
## 2026-11-29T07:29:55.507Z · batch · M1

### 六关结果

| 关 | 状态 |
| --- | --- |
| 1 | 通过 |
| 2 | 通过 |
| 3 | 通过 |
| 4 | 未通过 |
| 5 | 通过 |
| 6 | 未运行（前置关卡未通过） |

### 问题清单

| 级别 | 代码 | 定位 | 说明 |
| --- | --- | --- | --- |
| error | G4.leak_term | B12 / S03_m1_beihai_waihai_herbs.bundle.json / herb.zhongtian.yundu_star_spring_tea / content_core | 公开字段命中正典剧透词 「██」(len=5, sha8=17ae5813)，原字段 UTF-16 [120, 125) |
| error | G4.leak_term | B12 / S03_m1_beihai_waihai_herbs.bundle.json / herb.zhongtian.yundu_star_spring_tea / body_json.uses.0 | 公开字段命中正典剧透词 「██」(len=5, sha8=17ae5813)，原字段 UTF-16 [2, 7) |
| error | G4.leak_term | B12 / S03_m1_beihai_waihai_herbs.bundle.json / herb.zhongtian.wangchuan_qingchen_bud / content_core | 公开字段命中正典剧透词 「██」(len=5, sha8=b24d4e24)，原字段 UTF-16 [40, 45) |
| error | G4.leak_term | B12 / S03_m1_beihai_waihai_herbs.bundle.json / herb.zhongtian.wangchuan_qingchen_bud / body_json.habitat | 公开字段命中正典剧透词 「██」(len=5, sha8=b24d4e24)，原字段 UTF-16 [21, 26) |
| error | G4.leak_term | B12 / S03_m1_beihai_waihai_herbs.bundle.json / herb.zhongtian.wangchuan_qingchen_bud / body_json.season | 公开字段命中正典剧透词 「██」(len=4, sha8=03d55d6f)，原字段 UTF-16 [1, 5) |
| error | G4.leak_term | B12 / S03_m1_beihai_waihai_herbs.bundle.json / herb.zhongtian.wangchuan_warm_bian_flower / title | 公开字段命中正典剧透词 「██」(len=5, sha8=b24d4e24)，原字段 UTF-16 [2, 7) |
| error | G4.leak_term | B12 / S03_m1_beihai_waihai_herbs.bundle.json / herb.zhongtian.wangchuan_warm_bian_flower / content_core | 公开字段命中正典剧透词 「██」(len=5, sha8=b24d4e24)，原字段 UTF-16 [2, 7) |
| error | G4.leak_term | B12 / S03_m1_beihai_waihai_herbs.bundle.json / herb.zhongtian.wangchuan_warm_bian_flower / keys.0.key | 公开字段命中正典剧透词 「██」(len=5, sha8=b24d4e24)，原字段 UTF-16 [2, 7) |
| error | G4.leak_term | B12 / S03_m1_beihai_waihai_herbs.bundle.json / herb.zhongtian.wangchuan_warm_bian_flower / keys.1.key | 公开字段命中正典剧透词 「██」(len=5, sha8=b24d4e24)，原字段 UTF-16 [0, 5) |
| error | G4.leak_term | B12 / S03_m1_beihai_waihai_herbs.bundle.json / herb.zhongtian.wangchuan_qingchen_bud / lore_relations.26.note | 公开字段命中正典剧透词 「██」(len=5, sha8=b24d4e24)，原字段 UTF-16 [1, 6) |
| error | G4.leak_term | B12 / S03_m1_beihai_waihai_herbs.bundle.json / herb.zhongtian.yundu_star_spring_tea / lore_relations.22.note | 公开字段命中正典剧透词 「██」(len=5, sha8=17ae5813)，原字段 UTF-16 [15, 20) |
| error | G4.leak_term | B12 / S03_m1_beihai_waihai_herbs.bundle.json / herb.zhongtian.wangchuan_warm_bian_flower / canon_facts.11.subject | 公开字段命中正典剧透词 「██」(len=5, sha8=b24d4e24)，原字段 UTF-16 [2, 7) |
| error | G4.guard_invalid | B12 / S03_m1_beihai_waihai_herbs.bundle.json / herb.zhongtian.taiwei_hearth_tea / pack-meta.leak_terms_guard.8.terms.0 | 登记的里层词已出现在公开语料中 「██」(len=4, sha8=fd0f1b84) |
| info | G5.distribution_info | B12 | 阵营 none=85，tianting=3，difu=2；地域 dongcang=16，xihuang=14，nanman=30，beihai=18，zhongtian=6，waihai=6 |

### 本次引用的 lint_allow

| 来源 | 规则 | 词 | 条目 | 理由 |
| --- | --- | --- | --- | --- |
| 全局 | legacy_prototype | 蛊宗 | — | 正典宗门全称「织星灵蛊宗」天然包含「蛊宗」二字子串，属正典合法用词；其余旧种子原型名继续拦截。 |

### 里程碑累计条数与配额

| 里程碑 | 批次状态 | 实际条数 / 目标 | 实际片数 / 目标 |
| --- | --- | ---: | ---: |
| M1 | 已声明完成 | 90 / 90 | 3 / 3 |

| 里程碑 | 配额 | 桶组 | 实际 | 目标 |
| --- | --- | --- | ---: | ---: |
| M1 | 阵营 | none | 85 | — |
| M1 | 阵营 | tianting | 3 | — |
| M1 | 阵营 | difu | 2 | — |
| M1 | 地域 | dongcang | 16 | 20 |
| M1 | 地域 | xihuang | 14 | 16 |
| M1 | 地域 | nanman | 30 | 28 |
| M1 | 地域 | beihai | 18 | 16 |
| M1 | 地域 | waihai + zhongtian | 12 | 10 |

## 2026-11-29T07:33:22.224Z · batch · M1

### 六关结果

| 关 | 状态 |
| --- | --- |
| 1 | 通过 |
| 2 | 通过 |
| 3 | 通过 |
| 4 | 通过 |
| 5 | 通过 |
| 6 | 通过 |

### 问题清单

| 级别 | 代码 | 定位 | 说明 |
| --- | --- | --- | --- |
| info | G5.distribution_info | B12 | 阵营 none=85，tianting=3，difu=2；地域 dongcang=16，xihuang=14，nanman=30，beihai=18，zhongtian=6，waihai=6 |

### 本次引用的 lint_allow

| 来源 | 规则 | 词 | 条目 | 理由 |
| --- | --- | --- | --- | --- |
| 全局 | legacy_prototype | 蛊宗 | — | 正典宗门全称「织星灵蛊宗」天然包含「蛊宗」二字子串，属正典合法用词；其余旧种子原型名继续拦截。 |

### 里程碑累计条数与配额

| 里程碑 | 批次状态 | 实际条数 / 目标 | 实际片数 / 目标 |
| --- | --- | ---: | ---: |
| M1 | 已声明完成 | 90 / 90 | 3 / 3 |

| 里程碑 | 配额 | 桶组 | 实际 | 目标 |
| --- | --- | --- | ---: | ---: |
| M1 | 阵营 | none | 85 | — |
| M1 | 阵营 | tianting | 3 | — |
| M1 | 阵营 | difu | 2 | — |
| M1 | 地域 | dongcang | 16 | 20 |
| M1 | 地域 | xihuang | 14 | 16 |
| M1 | 地域 | nanman | 30 | 28 |
| M1 | 地域 | beihai | 18 | 16 |
| M1 | 地域 | waihai + zhongtian | 12 | 10 |

## 2026-11-29T10:06:44.647Z · all · M1

### 六关结果

| 关 | 状态 |
| --- | --- |
| 1 | 通过 |
| 2 | 通过 |
| 3 | 通过 |
| 4 | 通过 |
| 5 | 通过 |
| 6 | 通过 |

### 问题清单

| 级别 | 代码 | 定位 | 说明 |
| --- | --- | --- | --- |
| info | G5.distribution_info | B12 | 阵营 none=85，tianting=3，difu=2；地域 dongcang=16，xihuang=14，nanman=30，beihai=18，zhongtian=6，waihai=6 |

### 本次引用的 lint_allow

| 来源 | 规则 | 词 | 条目 | 理由 |
| --- | --- | --- | --- | --- |
| 全局 | legacy_prototype | 蛊宗 | — | 正典宗门全称「织星灵蛊宗」天然包含「蛊宗」二字子串，属正典合法用词；其余旧种子原型名继续拦截。 |

### 里程碑累计条数与配额

| 里程碑 | 批次状态 | 实际条数 / 目标 | 实际片数 / 目标 |
| --- | --- | ---: | ---: |
| M1 | 已声明完成 | 90 / 90 | 3 / 3 |

| 里程碑 | 配额 | 桶组 | 实际 | 目标 |
| --- | --- | --- | ---: | ---: |
| M1 | 阵营 | none | 85 | — |
| M1 | 阵营 | tianting | 3 | — |
| M1 | 阵营 | difu | 2 | — |
| M1 | 地域 | dongcang | 16 | 20 |
| M1 | 地域 | xihuang | 14 | 16 |
| M1 | 地域 | nanman | 30 | 28 |
| M1 | 地域 | beihai | 18 | 16 |
| M1 | 地域 | waihai + zhongtian | 12 | 10 |

## 2026-11-29T12:09:59.798Z · all · M1

### 六关结果

| 关 | 状态 |
| --- | --- |
| 1 | 通过 |
| 2 | 通过 |
| 3 | 通过 |
| 4 | 通过 |
| 5 | 通过 |
| 6 | 通过 |

### 问题清单

| 级别 | 代码 | 定位 | 说明 |
| --- | --- | --- | --- |
| info | G5.distribution_info | B12 | 阵营 none=85，tianting=3，difu=2；地域 dongcang=16，xihuang=14，nanman=30，beihai=18，zhongtian=6，waihai=6 |

### 本次引用的 lint_allow

| 来源 | 规则 | 词 | 条目 | 理由 |
| --- | --- | --- | --- | --- |
| 全局 | legacy_prototype | 蛊宗 | — | 正典宗门全称「织星灵蛊宗」天然包含「蛊宗」二字子串，属正典合法用词；其余旧种子原型名继续拦截。 |

### 里程碑累计条数与配额

| 里程碑 | 批次状态 | 实际条数 / 目标 | 实际片数 / 目标 |
| --- | --- | ---: | ---: |
| M1 | 已声明完成 | 90 / 90 | 3 / 3 |

| 里程碑 | 配额 | 桶组 | 实际 | 目标 |
| --- | --- | --- | ---: | ---: |
| M1 | 阵营 | none | 85 | — |
| M1 | 阵营 | tianting | 3 | — |
| M1 | 阵营 | difu | 2 | — |
| M1 | 地域 | dongcang | 16 | 20 |
| M1 | 地域 | xihuang | 14 | 16 |
| M1 | 地域 | nanman | 30 | 28 |
| M1 | 地域 | beihai | 18 | 16 |
| M1 | 地域 | waihai + zhongtian | 12 | 10 |

## 2026-12-01T17:46:52.819Z · all · M1

### 六关结果

| 关 | 状态 |
| --- | --- |
| 1 | 未运行（上游未通过） |
| 2 | 未运行（上游未通过） |
| 3 | 未运行（上游未通过） |
| 4 | 未运行（上游未通过） |
| 5 | 未运行（上游未通过） |
| 6 | 未运行（上游未通过） |

### 问题清单

| 级别 | 代码 | 定位 | 说明 |
| --- | --- | --- | --- |
| error | upstream_invalid | B01 | 已存在的上游批次未通过 1–5 关，请先校验并修复上游 |
| info | G5.distribution_info | B12 | 阵营 none=85，tianting=3，difu=2；地域 dongcang=16，xihuang=14，nanman=30，beihai=18，zhongtian=6，waihai=6 |

### 本次引用的 lint_allow

| 来源 | 规则 | 词 | 条目 | 理由 |
| --- | --- | --- | --- | --- |
| — | — | — | — | 无 |

### 里程碑累计条数与配额

| 里程碑 | 批次状态 | 实际条数 / 目标 | 实际片数 / 目标 |
| --- | --- | ---: | ---: |
| M1 | 已声明完成 | 90 / 90 | 3 / 3 |

| 里程碑 | 配额 | 桶组 | 实际 | 目标 |
| --- | --- | --- | ---: | ---: |
| M1 | 阵营 | none | 85 | — |
| M1 | 阵营 | tianting | 3 | — |
| M1 | 阵营 | difu | 2 | — |
| M1 | 地域 | dongcang | 16 | 20 |
| M1 | 地域 | xihuang | 14 | 16 |
| M1 | 地域 | nanman | 30 | 28 |
| M1 | 地域 | beihai | 18 | 16 |
| M1 | 地域 | waihai + zhongtian | 12 | 10 |

## 2026-12-01T17:49:06.446Z · all · M1

### 六关结果

| 关 | 状态 |
| --- | --- |
| 1 | 通过 |
| 2 | 通过 |
| 3 | 通过 |
| 4 | 未通过 |
| 5 | 通过 |
| 6 | 未运行（前置关卡未通过） |

### 问题清单

| 级别 | 代码 | 定位 | 说明 |
| --- | --- | --- | --- |
| info | G5.distribution_info | B12 | 阵营 none=85，tianting=3，difu=2；地域 dongcang=16，xihuang=14，nanman=30，beihai=18，zhongtian=6，waihai=6 |

### 本次引用的 lint_allow

| 来源 | 规则 | 词 | 条目 | 理由 |
| --- | --- | --- | --- | --- |
| 全局 | legacy_prototype | 蛊宗 | — | 正典宗门全称「织星灵蛊宗」天然包含「蛊宗」二字子串，属正典合法用词；其余旧种子原型名继续拦截。 |

### 里程碑累计条数与配额

| 里程碑 | 批次状态 | 实际条数 / 目标 | 实际片数 / 目标 |
| --- | --- | ---: | ---: |
| M1 | 已声明完成 | 90 / 90 | 3 / 3 |

| 里程碑 | 配额 | 桶组 | 实际 | 目标 |
| --- | --- | --- | ---: | ---: |
| M1 | 阵营 | none | 85 | — |
| M1 | 阵营 | tianting | 3 | — |
| M1 | 阵营 | difu | 2 | — |
| M1 | 地域 | dongcang | 16 | 20 |
| M1 | 地域 | xihuang | 14 | 16 |
| M1 | 地域 | nanman | 30 | 28 |
| M1 | 地域 | beihai | 18 | 16 |
| M1 | 地域 | waihai + zhongtian | 12 | 10 |

## 2026-12-01T17:49:46.769Z · all · M1

### 六关结果

| 关 | 状态 |
| --- | --- |
| 1 | 通过 |
| 2 | 通过 |
| 3 | 通过 |
| 4 | 通过 |
| 5 | 通过 |
| 6 | 未通过 |

### 问题清单

| 级别 | 代码 | 定位 | 说明 |
| --- | --- | --- | --- |
| info | G5.distribution_info | B12 | 阵营 none=85，tianting=3，difu=2；地域 dongcang=16，xihuang=14，nanman=30，beihai=18，zhongtian=6，waihai=6 |

### 本次引用的 lint_allow

| 来源 | 规则 | 词 | 条目 | 理由 |
| --- | --- | --- | --- | --- |
| 全局 | legacy_prototype | 蛊宗 | — | 正典宗门全称「织星灵蛊宗」天然包含「蛊宗」二字子串，属正典合法用词；其余旧种子原型名继续拦截。 |

### 里程碑累计条数与配额

| 里程碑 | 批次状态 | 实际条数 / 目标 | 实际片数 / 目标 |
| --- | --- | ---: | ---: |
| M1 | 已声明完成 | 90 / 90 | 3 / 3 |

| 里程碑 | 配额 | 桶组 | 实际 | 目标 |
| --- | --- | --- | ---: | ---: |
| M1 | 阵营 | none | 85 | — |
| M1 | 阵营 | tianting | 3 | — |
| M1 | 阵营 | difu | 2 | — |
| M1 | 地域 | dongcang | 16 | 20 |
| M1 | 地域 | xihuang | 14 | 16 |
| M1 | 地域 | nanman | 30 | 28 |
| M1 | 地域 | beihai | 18 | 16 |
| M1 | 地域 | waihai + zhongtian | 12 | 10 |

## 2026-12-01T17:51:34.509Z · all · M1

### 六关结果

| 关 | 状态 |
| --- | --- |
| 1 | 未运行（上游未通过） |
| 2 | 未运行（上游未通过） |
| 3 | 未运行（上游未通过） |
| 4 | 未运行（上游未通过） |
| 5 | 未运行（上游未通过） |
| 6 | 未运行（上游未通过） |

### 问题清单

| 级别 | 代码 | 定位 | 说明 |
| --- | --- | --- | --- |
| error | upstream_invalid | B05 | 已存在的上游批次未通过 1–5 关，请先校验并修复上游 |
| info | G5.distribution_info | B12 | 阵营 none=85，tianting=3，difu=2；地域 dongcang=16，xihuang=14，nanman=30，beihai=18，zhongtian=6，waihai=6 |

### 本次引用的 lint_allow

| 来源 | 规则 | 词 | 条目 | 理由 |
| --- | --- | --- | --- | --- |
| — | — | — | — | 无 |

### 里程碑累计条数与配额

| 里程碑 | 批次状态 | 实际条数 / 目标 | 实际片数 / 目标 |
| --- | --- | ---: | ---: |
| M1 | 已声明完成 | 90 / 90 | 3 / 3 |

| 里程碑 | 配额 | 桶组 | 实际 | 目标 |
| --- | --- | --- | ---: | ---: |
| M1 | 阵营 | none | 85 | — |
| M1 | 阵营 | tianting | 3 | — |
| M1 | 阵营 | difu | 2 | — |
| M1 | 地域 | dongcang | 16 | 20 |
| M1 | 地域 | xihuang | 14 | 16 |
| M1 | 地域 | nanman | 30 | 28 |
| M1 | 地域 | beihai | 18 | 16 |
| M1 | 地域 | waihai + zhongtian | 12 | 10 |

## 2026-12-01T17:51:59.924Z · all · M1

### 六关结果

| 关 | 状态 |
| --- | --- |
| 1 | 通过 |
| 2 | 通过 |
| 3 | 通过 |
| 4 | 通过 |
| 5 | 通过 |
| 6 | 通过 |

### 问题清单

| 级别 | 代码 | 定位 | 说明 |
| --- | --- | --- | --- |
| info | G5.distribution_info | B12 | 阵营 none=85，tianting=3，difu=2；地域 dongcang=16，xihuang=14，nanman=30，beihai=18，zhongtian=6，waihai=6 |

### 本次引用的 lint_allow

| 来源 | 规则 | 词 | 条目 | 理由 |
| --- | --- | --- | --- | --- |
| 全局 | legacy_prototype | 蛊宗 | — | 正典宗门全称「织星灵蛊宗」天然包含「蛊宗」二字子串，属正典合法用词；其余旧种子原型名继续拦截。 |

### 里程碑累计条数与配额

| 里程碑 | 批次状态 | 实际条数 / 目标 | 实际片数 / 目标 |
| --- | --- | ---: | ---: |
| M1 | 已声明完成 | 90 / 90 | 3 / 3 |

| 里程碑 | 配额 | 桶组 | 实际 | 目标 |
| --- | --- | --- | ---: | ---: |
| M1 | 阵营 | none | 85 | — |
| M1 | 阵营 | tianting | 3 | — |
| M1 | 阵营 | difu | 2 | — |
| M1 | 地域 | dongcang | 16 | 20 |
| M1 | 地域 | xihuang | 14 | 16 |
| M1 | 地域 | nanman | 30 | 28 |
| M1 | 地域 | beihai | 18 | 16 |
| M1 | 地域 | waihai + zhongtian | 12 | 10 |

## 2026-12-01T18:01:15.754Z · all · M1

### 六关结果

| 关 | 状态 |
| --- | --- |
| 1 | 通过 |
| 2 | 通过 |
| 3 | 通过 |
| 4 | 通过 |
| 5 | 通过 |
| 6 | 通过 |

### 问题清单

| 级别 | 代码 | 定位 | 说明 |
| --- | --- | --- | --- |
| info | G5.distribution_info | B12 | 阵营 none=85，tianting=3，difu=2；地域 dongcang=16，xihuang=14，nanman=30，beihai=18，zhongtian=6，waihai=6 |

### 本次引用的 lint_allow

| 来源 | 规则 | 词 | 条目 | 理由 |
| --- | --- | --- | --- | --- |
| 全局 | legacy_prototype | 蛊宗 | — | 正典宗门全称「织星灵蛊宗」天然包含「蛊宗」二字子串，属正典合法用词；其余旧种子原型名继续拦截。 |

### 里程碑累计条数与配额

| 里程碑 | 批次状态 | 实际条数 / 目标 | 实际片数 / 目标 |
| --- | --- | ---: | ---: |
| M1 | 已声明完成 | 90 / 90 | 3 / 3 |

| 里程碑 | 配额 | 桶组 | 实际 | 目标 |
| --- | --- | --- | ---: | ---: |
| M1 | 阵营 | none | 85 | — |
| M1 | 阵营 | tianting | 3 | — |
| M1 | 阵营 | difu | 2 | — |
| M1 | 地域 | dongcang | 16 | 20 |
| M1 | 地域 | xihuang | 14 | 16 |
| M1 | 地域 | nanman | 30 | 28 |
| M1 | 地域 | beihai | 18 | 16 |
| M1 | 地域 | waihai + zhongtian | 12 | 10 |

## 2026-12-03T14:12:36.895Z · batch · M2

### 六关结果

| 关 | 状态 |
| --- | --- |
| 1 | 通过 |
| 2 | 通过 |
| 3 | 通过 |
| 4 | 通过 |
| 5 | 通过 |
| 6 | 通过 |

### 问题清单

| 级别 | 代码 | 定位 | 说明 |
| --- | --- | --- | --- |
| info | G5.distribution_info | B12 | 阵营 none=295，tianting=3，difu=2；地域 dongcang=65，xihuang=58，nanman=83，beihai=62，zhongtian=12，waihai=14，global=6 |

### 本次引用的 lint_allow

| 来源 | 规则 | 词 | 条目 | 理由 |
| --- | --- | --- | --- | --- |
| 全局 | legacy_prototype | 蛊宗 | — | 正典宗门全称「织星灵蛊宗」天然包含「蛊宗」二字子串，属正典合法用词；其余旧种子原型名继续拦截。 |

### 里程碑累计条数与配额

| 里程碑 | 批次状态 | 实际条数 / 目标 | 实际片数 / 目标 |
| --- | --- | ---: | ---: |
| M1 | 已声明完成 | 90 / 90 | 3 / 3 |
| M2 | 已声明完成 | 300 / 300 | 8 / 8 |

| 里程碑 | 配额 | 桶组 | 实际 | 目标 |
| --- | --- | --- | ---: | ---: |
| M1 | 阵营 | none | 85 | — |
| M1 | 阵营 | tianting | 3 | — |
| M1 | 阵营 | difu | 2 | — |
| M1 | 地域 | dongcang | 16 | 20 |
| M1 | 地域 | xihuang | 14 | 16 |
| M1 | 地域 | nanman | 30 | 28 |
| M1 | 地域 | beihai | 18 | 16 |
| M1 | 地域 | waihai + zhongtian | 12 | 10 |
| M2 | 阵营 | none | 295 | — |
| M2 | 阵营 | tianting | 3 | — |
| M2 | 阵营 | difu | 2 | — |
| M2 | 地域 | dongcang | 65 | 66 |
| M2 | 地域 | xihuang | 58 | 55 |
| M2 | 地域 | nanman | 83 | 92 |
| M2 | 地域 | beihai | 62 | 52 |
| M2 | 地域 | waihai + zhongtian | 26 | 35 |
| M2 | 地域 | global | 6 | 0 |
