#!/usr/bin/env python3
"""Merge legacy question bank with curated additions, validate, write src/data.js."""
import json
import re
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
legacy = (ROOT / "legacy" / "js" / "data.js").read_text(encoding="utf-8")
base = json.loads(re.search(r"const questionBank = (\[.*\]);", legacy, re.S).group(1))


def Q(level, kind, text, pinyin, source, clue, blanks, prompt=None):
    d = {
        "type": kind,
        "level": level,
        "text": text,
        "pinyin": pinyin,
        "source": source,
        "clue": clue,
        "blanks": blanks,
    }
    if kind == "poetry":
        d["prompt"] = prompt
    return d


ADD = [
    # ---------- L1 成语 ----------
    (1, "idiom", "三心二意", "sān xīn èr yì", "元 · 关汉卿《救风尘》", "形容犹豫不决，意志不专一", [3], None),
    (1, "idiom", "十全十美", "shí quán shí měi", "清 · 陈朗《雪月梅传》", "形容各方面都非常完美，毫无缺陷", [3], None),
    (1, "idiom", "百发百中", "bǎi fā bǎi zhòng", "《战国策 · 西周策》", "形容射箭或射击非常准确，也比喻做事极有把握", [3], None),
    (1, "idiom", "千军万马", "qiān jūn wàn mǎ", "《南史 · 陈庆之传》", "形容雄壮的队伍或浩大的声势", [2], None),
    (1, "idiom", "万紫千红", "wàn zǐ qiān hóng", "宋 · 朱熹《春日》", "形容百花齐放、色彩艳丽的春天景象", [3], None),
    (1, "idiom", "龙飞凤舞", "lóng fēi fèng wǔ", "宋 · 苏轼《表忠观碑》", "形容书法笔势舒展活泼，也形容气势奔放", [2], None),
    (1, "idiom", "欢天喜地", "huān tiān xǐ dì", "元 · 王实甫《西厢记》", "形容非常欢喜高兴", [2], None),
    (1, "idiom", "鸟语花香", "niǎo yǔ huā xiāng", "清 · 李渔《比目鱼》", "形容春天鸟儿鸣唱、花儿飘香的美好景象", [1], None),
    # ---------- L1 诗词 ----------
    (1, "poetry", "汗滴禾下土", "hàn dī hé xià tǔ", "唐 · 李绅《悯农》", "农民在烈日下劳作，汗水滴落在禾苗下的泥土里", [3], "锄禾日当午"),
    (1, "poetry", "曲项向天歌", "qū xiàng xiàng tiān gē", "唐 · 骆宾王《咏鹅》", "白鹅弯着脖子朝天欢叫", [0], "鹅鹅鹅"),
    (1, "poetry", "二月春风似剪刀", "èr yuè chūn fēng sì jiǎn dāo", "唐 · 贺知章《咏柳》", "把春风比作灵巧的剪刀，裁出细嫩的柳叶", [5], "不知细叶谁裁出"),
    (1, "poetry", "春江水暖鸭先知", "chūn jiāng shuǐ nuǎn yā xiān zhī", "宋 · 苏轼《惠崇春江晚景》", "鸭子最先感知到春天江水回暖", [5], "竹外桃花三两枝"),
    (1, "poetry", "霜叶红于二月花", "shuāng yè hóng yú èr yuè huā", "唐 · 杜牧《山行》", "经霜的枫叶比二月的春花还要红艳", [4], "停车坐爱枫林晚"),
    (1, "poetry", "一枝红杏出墙来", "yī zhī hóng xìng chū qiáng lái", "宋 · 叶绍翁《游园不值》", "满园春色关不住，一枝红杏探出墙头", [3], "春色满园关不住"),
    (1, "poetry", "疑是银河落九天", "yí shì yín hé luò jiǔ tiān", "唐 · 李白《望庐山瀑布》", "瀑布飞泻而下，仿佛银河从九天倾落", [4], "飞流直下三千尺"),
    (1, "poetry", "江枫渔火对愁眠", "jiāng fēng yú huǒ duì chóu mián", "唐 · 张继《枫桥夜泊》", "江边枫树与渔家灯火，伴着旅人愁绪难眠", [6], "月落乌啼霜满天"),
    # ---------- L2 成语 ----------
    (2, "idiom", "胸有成竹", "xiōng yǒu chéng zhú", "宋 · 苏轼《文与可画筼筜谷偃竹记》", "比喻做事之前已有通盘的考虑和把握", [3], None),
    (2, "idiom", "水滴石穿", "shuǐ dī shí chuān", "宋 · 罗大经《鹤林玉露》", "比喻只要坚持不懈，事情就能成功", [3], None),
    (2, "idiom", "铁杵成针", "tiě chǔ chéng zhēn", "宋 · 祝穆《方舆胜览》", "比喻只要有毅力、肯下功夫，事情就能成功", [3], None),
    (2, "idiom", "滥竽充数", "làn yú chōng shù", "《韩非子 · 内储说上》", "比喻没有真才实学的人混在行家里充数", [3], None),
    (2, "idiom", "草木皆兵", "cǎo mù jiē bīng", "《晋书 · 苻坚载记》", "形容人在惊慌时疑神疑鬼", [3], None),
    (2, "idiom", "唇亡齿寒", "chún wáng chǐ hán", "《左传 · 僖公五年》", "比喻关系密切，利害相关", [3], None),
    (2, "idiom", "一诺千金", "yī nuò qiān jīn", "《史记 · 季布栾布列传》", "形容说话算数，极有信用", [1], None),
    (2, "idiom", "不耻下问", "bù chǐ xià wèn", "《论语 · 公冶长》", "不以向地位比自己低、学问比自己少的人请教为耻", [2], None),
    # ---------- L2 诗词 ----------
    (2, "poetry", "春风不度玉门关", "chūn fēng bù dù yù mén guān", "唐 · 王之涣《凉州词》", "春风都吹不到玉门关外，边塞荒凉可见一斑", [3], "羌笛何须怨杨柳"),
    (2, "poetry", "天下谁人不识君", "tiān xià shuí rén bù shí jūn", "唐 · 高适《别董大》", "以豪迈之语宽慰友人：凭你的才名，天下谁不认识你", [5], "莫愁前路无知己"),
    (2, "poetry", "一片冰心在玉壶", "yī piàn bīng xīn zài yù hú", "唐 · 王昌龄《芙蓉楼送辛渐》", "以冰心玉壶自喻，表明自己冰清玉洁、坚贞自守", [2], "洛阳亲友如相问"),
    (2, "poetry", "门泊东吴万里船", "mén bó dōng wú wàn lǐ chuán", "唐 · 杜甫《绝句》", "门外停泊着来自东吴、行程万里的船只", [2], "窗含西岭千秋雪"),
    (2, "poetry", "映日荷花别样红", "yìng rì hé huā bié yàng hóng", "宋 · 杨万里《晓出净慈寺送林子方》", "荷花在阳光映照下显得格外红艳", [5], "接天莲叶无穷碧"),
    (2, "poetry", "为有源头活水来", "wèi yǒu yuán tóu huó shuǐ lái", "宋 · 朱熹《观书有感》", "池塘清澈，是因为有活水从源头不断流来", [4], "问渠那得清如许"),
    (2, "poetry", "万条垂下绿丝绦", "wàn tiáo chuí xià lǜ sī tāo", "唐 · 贺知章《咏柳》", "柳枝如万条绿色丝带低垂", [4], "碧玉妆成一树高"),
    (2, "poetry", "早有蜻蜓立上头", "zǎo yǒu qīng tíng lì shàng tóu", "宋 · 杨万里《小池》", "小荷刚露尖角，早有蜻蜓立在上面", [2], "小荷才露尖尖角"),
    # ---------- L3 成语 ----------
    (3, "idiom", "望梅止渴", "wàng méi zhǐ kě", "《世说新语 · 假谲》", "比喻用空想或空话安慰自己", [3], None),
    (3, "idiom", "破镜重圆", "pò jìng chóng yuán", "唐 · 孟棨《本事诗 · 情感》", "比喻夫妻失散或决裂后重新团聚", [2], None),
    (3, "idiom", "唇枪舌剑", "chún qiāng shé jiàn", "元 · 高文秀《渑池会》", "形容争辩激烈，言辞锋利", [3], None),
    (3, "idiom", "一鸣惊人", "yī míng jīng rén", "《史记 · 滑稽列传》", "比喻平时没有突出表现，一下子做出惊人的成绩", [1], None),
    (3, "idiom", "曲高和寡", "qǔ gāo hè guǎ", "战国 · 宋玉《对楚王问》", "比喻言论或作品不通俗，能了解的人很少", [2], None),
    (3, "idiom", "因噎废食", "yīn yē fèi shí", "《吕氏春秋 · 荡兵》", "比喻因为怕出问题，索性不干", [3], None),
    (3, "idiom", "缘木求鱼", "yuán mù qiú yú", "《孟子 · 梁惠王上》", "比喻方向或方法不对，不可能达到目的", [3], None),
    (3, "idiom", "胶柱鼓瑟", "jiāo zhù gǔ sè", "《史记 · 廉颇蔺相如列传》", "比喻拘泥固执，不知变通", [1], None),
    # ---------- L3 诗词 ----------
    (3, "poetry", "月是故乡明", "yuè shì gù xiāng míng", "唐 · 杜甫《月夜忆舍弟》", "天下明月都一样，却觉得故乡的月亮最明亮", [3], "露从今夜白"),
    (3, "poetry", "江春入旧年", "jiāng chūn rù jiù nián", "唐 · 王湾《次北固山下》", "江南春意已悄悄进入旧年岁末", [2], "海日生残夜"),
    (3, "poetry", "春风送暖入屠苏", "chūn fēng sòng nuǎn rù tú sū", "宋 · 王安石《元日》", "和暖春风送来新岁，人们饮屠苏酒迎新", [6], "爆竹声中一岁除"),
    (3, "poetry", "只缘身在此山中", "zhǐ yuán shēn zài cǐ shān zhōng", "宋 · 苏轼《题西林壁》", "看不清庐山真面目，只因自己身在山中", [5], "不识庐山真面目"),
    (3, "poetry", "不及汪伦送我情", "bù jí wāng lún sòng wǒ qíng", "唐 · 李白《赠汪伦》", "桃花潭水再深，也比不上汪伦送别之情", [4], "桃花潭水深千尺"),
    (3, "poetry", "直挂云帆济沧海", "zhí guà yún fān jì cāng hǎi", "唐 · 李白《行路难》", "总有一天能乘长风破巨浪，高挂云帆横渡沧海", [5], "长风破浪会有时"),
    (3, "poetry", "任尔东西南北风", "rèn ěr dōng xī nán běi fēng", "清 · 郑燮《竹石》", "任凭四面来风，竹子依然坚韧挺立", [2], "千磨万击还坚劲"),
    (3, "poetry", "留取丹心照汗青", "liú qǔ dān xīn zhào hàn qīng", "宋 · 文天祥《过零丁洋》", "以赤诚之心光耀史册，表明舍生取义之志", [5], "人生自古谁无死"),
    # ---------- L4 成语 ----------
    (4, "idiom", "东施效颦", "dōng shī xiào pín", "《庄子 · 天运》", "比喻盲目模仿，效果适得其反", [3], None),
    (4, "idiom", "南柯一梦", "nán kē yī mèng", "唐 · 李公佐《南柯太守传》", "泛指一场梦，或比喻空欢喜一场", [3], None),
    (4, "idiom", "黄粱一梦", "huáng liáng yī mèng", "唐 · 沈既济《枕中记》", "比喻虚幻不能实现的梦想", [2], None),
    (4, "idiom", "请君入瓮", "qǐng jūn rù wèng", "《资治通鉴 · 唐纪》", "比喻用某人整治别人的办法来整治他自己", [3], None),
    (4, "idiom", "焚膏继晷", "fén gāo jì guǐ", "唐 · 韩愈《进学解》", "形容勤奋地工作或读书，夜以继日", [3], None),
    (4, "idiom", "汗牛充栋", "hàn niú chōng dòng", "唐 · 柳宗元《文通先生陆给事墓表》", "形容藏书非常多", [3], None),
    (4, "idiom", "筚路蓝缕", "bì lù lán lǚ", "《左传 · 宣公十二年》", "形容创业的艰苦", [2], None),
    (4, "idiom", "三人成虎", "sān rén chéng hǔ", "《战国策 · 魏策二》", "比喻谣言重复多次，就能使人信以为真", [3], None),
    # ---------- L4 诗词 ----------
    (4, "poetry", "一树碧无情", "yī shù bì wú qíng", "唐 · 李商隐《蝉》", "蝉鸣到五更稀疏欲断，而满树碧绿依旧无情", [3], "五更疏欲断"),
    (4, "poetry", "山色空蒙雨亦奇", "shān sè kōng méng yǔ yì qí", "宋 · 苏轼《饮湖上初晴后雨》", "雨雾笼罩下，西湖山色迷蒙，也别有奇趣", [3], "水光潋滟晴方好"),
    (4, "poetry", "无边丝雨细如愁", "wú biān sī yǔ xì rú chóu", "宋 · 秦观《浣溪沙》", "无边细雨如愁绪般绵密", [6], "自在飞花轻似梦"),
    (4, "poetry", "落日故人情", "luò rì gù rén qíng", "唐 · 李白《送友人》", "落日缓缓而下，像故人依依惜别之情", [2], "浮云游子意"),
    (4, "poetry", "独钓寒江雪", "dú diào hán jiāng xuě", "唐 · 柳宗元《江雪》", "孤舟上老翁披蓑戴笠，独自在寒江雪中垂钓", [3], "孤舟蓑笠翁"),
    (4, "poetry", "云深不知处", "yún shēn bù zhī chù", "唐 · 贾岛《寻隐者不遇》", "隐者就在山中，可云雾深深不知在何处", [4], "只在此山中"),
    (4, "poetry", "性本爱丘山", "xìng běn ài qiū shān", "晋 · 陶渊明《归园田居》", "生性本来喜爱山川田园", [3], "少无适俗韵"),
    (4, "poetry", "相看两不厌", "xiāng kàn liǎng bù yàn", "唐 · 李白《独坐敬亭山》", "人与山彼此相看，怎么看也不厌倦", [4], "众鸟高飞尽"),
    # ---------- L5 成语 ----------
    (5, "idiom", "醍醐灌顶", "tí hú guàn dǐng", "唐 · 顾况《行路难》", "比喻听了高明的意见使人彻底醒悟", [3], None),
    (5, "idiom", "买椟还珠", "mǎi dú huán zhū", "《韩非子 · 外储说左上》", "比喻取舍不当，舍本逐末", [3], None),
    (5, "idiom", "暴虎冯河", "bào hǔ píng hé", "《诗经 · 小雅 · 小旻》", "比喻有勇无谋，冒险蛮干", [3], None),
    (5, "idiom", "分道扬镳", "fēn dào yáng biāo", "《北史 · 魏诸宗室传》", "比喻目标不同，各走各的路", [3], None),
    (5, "idiom", "罄竹难书", "qìng zhú nán shū", "《旧唐书 · 李密传》", "形容罪行多得写不完", [0], None),
    (5, "idiom", "螳臂当车", "táng bì dāng chē", "《庄子 · 人间世》", "比喻自不量力", [3], None),
    (5, "idiom", "首鼠两端", "shǒu shǔ liǎng duān", "《史记 · 魏其侯武安侯列传》", "形容迟疑不决或动摇不定", [3], None),
    (5, "idiom", "空谷足音", "kōng gǔ zú yīn", "《庄子 · 徐无鬼》", "比喻难得的音信、言论或事物", [3], None),
    # ---------- L5 诗词 ----------
    (5, "poetry", "砌下落梅如雪乱", "qì xià luò méi rú xuě luàn", "五代 · 李煜《清平乐》", "台阶下落梅纷飞，如雪般凌乱", [5], "别来春半"),
    (5, "poetry", "满城尽带黄金甲", "mǎn chéng jìn dài huáng jīn jiǎ", "唐 · 黄巢《不第后赋菊》", "满城菊花盛开，仿佛披上黄金铠甲", [6], "冲天香阵透长安"),
    (5, "poetry", "一将功成万骨枯", "yī jiàng gōng chéng wàn gǔ kū", "唐 · 曹松《己亥岁》", "一位将领功成名就，是无数士兵枯骨换来的", [5], "凭君莫话封侯事"),
    (5, "poetry", "人生长恨水长东", "rén shēng cháng hèn shuǐ cháng dōng", "五代 · 李煜《相见欢》", "人生遗憾无穷，如同江水永远东流", [4], "胭脂泪相留醉"),
    (5, "poetry", "云破月来花弄影", "yún pò yuè lái huā nòng yǐng", "宋 · 张先《天仙子》", "云散月出，花枝在月色下摇曳弄影", [6], "沙上并禽池上暝"),
    (5, "poetry", "明月夜短松冈", "míng yuè yè duǎn sōng gāng", "宋 · 苏轼《江城子 · 乙卯正月二十日夜记梦》", "料想年年令人断肠之处，是那明月之夜、矮松的山冈", [3], "料得年年肠断处"),
    (5, "poetry", "杨柳岸晓风残月", "yáng liǔ àn xiǎo fēng cán yuè", "宋 · 柳永《雨霖铃》", "酒醒时身在杨柳岸边，只有晓风与残月", [5], "今宵酒醒何处"),
    (5, "poetry", "为伊消得人憔悴", "wèi yī xiāo dé rén qiáo cuì", "宋 · 柳永《蝶恋花》", "为了她日渐消瘦也绝不后悔", [5], "衣带渐宽终不悔"),
]


new = []
for level in range(1, 6):
    i = 0
    for row in ADD:
        if row[0] != level:
            continue
        i += 1
        q = Q(*row)
        q = {"id": f"x{level}_{i:02d}", **q}
        new.append(q)

allq = base + new

seen = set()
for q in allq:
    key = (q.get("prompt", ""), q["text"])
    assert key not in seen, ("duplicate", key)
    seen.add(key)
    assert q["blanks"], q
    assert all(0 <= b < len(q["text"]) for b in q["blanks"]), q
    assert all(q[k] for k in ("text", "pinyin", "source", "clue")), q
    if q["type"] == "poetry":
        assert q.get("prompt"), q
    else:
        assert "prompt" not in q, q

# sanity: every pinyin syllable count matches char count (rough check)
for q in allq:
    if len(q["pinyin"].split()) != len(q["text"]):
        print("pinyin/char mismatch:", q["id"], q["text"], q["pinyin"])
        break
else:
    print("pinyin syllable counts OK")

print("total", len(allq), {l: sum(1 for q in allq if q["level"] == l) for l in range(1, 6)})
(ROOT / "src" / "data.js").write_text(
    "const QUESTION_BANK = " + json.dumps(allq, ensure_ascii=False, indent=2) + ";\n",
    encoding="utf-8",
)
print("wrote src/data.js")
