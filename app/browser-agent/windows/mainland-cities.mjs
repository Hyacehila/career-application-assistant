// Mainland prefecture- and county-level cities (standard name without 市).
// Data derived from cn-division 2026.0.1, https://github.com/kk-418/cn-division.
// Upstream source: Ministry of Civil Affairs, https://dmfw.mca.gov.cn/XzqhVersionPublish.html.
/*
MIT License

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
export const mainlandCities=new Set(`
  阿尔山 阿克苏 阿拉尔 阿拉山口 阿勒泰 阿图什 安达 安国 安康 安陆 安宁 安庆 安丘 安顺 安阳 鞍山 巴彦淖尔 巴中 霸州 白城
  白山 白杨 白银 百色 蚌埠 包头 宝鸡 保定 保山 北安 北海 北京 北流 北票 北屯 北镇 本溪 毕节 彬州 滨州
  亳州 博乐 沧州 草湖 岑溪 昌都 昌吉 昌邑 常德 常宁 常熟 常州 巢湖 朝阳 潮州 郴州 成都 承德 澄江 池州
  赤壁 赤峰 赤水 重庆 崇州 崇左 滁州 楚雄 慈溪 错那 达州 大安 大理 大连 大庆 大石桥 大同 大冶 丹东 丹江口
  丹阳 儋州 当阳 德惠 德令哈 德兴 德阳 德州 灯塔 登封 邓州 调兵山 定西 定州 东方 东港 东莞 东宁 东台 东兴
  东阳 东营 都江堰 都匀 敦化 敦煌 峨眉山 额尔古纳 鄂尔多斯 鄂州 恩平 恩施 二连浩特 防城港 肥城 汾阳 丰城 丰镇 凤城 佛山
  扶余 福安 福鼎 福清 福泉 福州 抚顺 抚远 抚州 阜康 阜新 阜阳 富锦 盖州 赣州 高安 高碑店 高密 高平 高邮
  高州 格尔木 个旧 根河 公主岭 巩义 共青城 古交 固原 广安 广德 广汉 广水 广元 广州 贵港 贵溪 贵阳 桂林 桂平
  哈尔滨 哈密 海安 海城 海东 海口 海林 海伦 海宁 海阳 邯郸 韩城 汉川 汉中 杭州 合肥 合山 合作 和龙 和田
  河池 河间 河津 河源 菏泽 贺州 鹤壁 鹤岗 鹤山 黑河 横州 衡水 衡阳 洪湖 洪江 侯马 呼和浩特 呼伦贝尔 胡杨河 湖州
  葫芦岛 虎林 华亭 华阴 华蓥 化州 桦甸 怀化 怀仁 淮安 淮北 淮南 黄冈 黄骅 黄山 黄石 辉县 会理 惠州 珲春
  霍尔果斯 霍林郭勒 霍州 鸡西 吉安 吉林 吉首 集安 济南 济宁 济源 佳木斯 嘉兴 嘉峪关 监利 简阳 建德 建瓯 江门 江山
  江阴 江油 胶州 焦作 蛟河 揭阳 介休 界首 金昌 金华 津市 锦州 晋城 晋江 晋中 晋州 京山 荆门 荆州 井冈山
  景德镇 景洪 靖江 靖西 九江 酒泉 句容 喀什 开封 开平 开原 开远 凯里 康定 可克达拉 克拉玛依 库车 库尔勒 奎屯 昆明
  昆山 昆玉 拉萨 来宾 莱西 莱阳 莱州 兰溪 兰州 廊坊 阆中 老河口 乐昌 乐陵 乐平 乐清 乐山 雷州 耒阳 冷水江
  醴陵 丽江 丽水 利川 荔浦 溧阳 连云港 连州 涟源 廉江 辽阳 辽源 聊城 林芝 林州 临沧 临汾 临海 临江 临清
  临夏 临湘 临沂 灵宝 灵武 凌海 凌源 浏阳 柳州 六安 六盘水 龙港 龙井 龙口 龙南 龙泉 龙岩 隆昌 陇南 娄底
  庐山 泸水 泸州 陆丰 禄丰 吕梁 滦州 罗定 洛阳 漯河 麻城 马鞍山 马尔康 满洲里 芒 茫崖 茂名 眉山 梅河口 梅州
  蒙自 孟州 弥勒 米林 汨罗 密山 绵阳 绵竹 明光 漠河 牡丹江 穆棱 那曲 南安 南昌 南充 南宫 南京 南宁 南平
  南通 南雄 南阳 讷河 内江 嫩江 宁安 宁波 宁德 宁国 宁乡 攀枝花 盘锦 盘州 磐石 彭州 邳州 平顶山 平度 平果
  平湖 平凉 平泉 凭祥 萍乡 泊头 莆田 濮阳 普洱 普宁 七台河 栖霞 祁阳 齐齐哈尔 启东 迁安 潜江 潜山 黔西 钦州
  秦皇岛 沁阳 青岛 青铜峡 青州 清远 清镇 庆阳 邛崃 琼海 曲阜 曲靖 衢州 泉州 仁怀 任丘 日喀则 日照 荣成 如皋
  汝州 乳山 瑞安 瑞昌 瑞金 瑞丽 三河 三门峡 三明 三沙 三亚 沙河 沙湾 厦门 山南 汕头 汕尾 商洛 商丘 上海
  上饶 尚志 韶关 韶山 邵东 邵武 邵阳 绍兴 射洪 深圳 深州 什邡 神木 沈阳 嵊州 十堰 石河子 石家庄 石狮 石首
  石嘴山 寿光 舒兰 双河 双辽 双鸭山 水富 朔州 四会 四平 松原 松滋 苏州 宿迁 宿州 绥芬河 绥化 随州 遂宁 塔城
  台山 台州 太仓 太原 泰安 泰兴 泰州 唐山 洮南 腾冲 滕州 天津 天门 天水 天长 铁力 铁岭 铁门关 通化 通辽
  同江 同仁 桐城 桐乡 铜川 铜陵 铜仁 图们 图木舒克 吐鲁番 瓦房店 万宁 万源 威海 潍坊 卫辉 渭南 温岭 温州 文昌
  文山 乌海 乌兰察布 乌兰浩特 乌鲁木齐 乌苏 无为 无锡 吴川 吴忠 芜湖 梧州 五常 五大连池 五家渠 五指山 武安 武冈 武汉 武威
  武穴 武夷山 舞钢 西安 西昌 西宁 锡林浩特 仙桃 咸宁 咸阳 香格里拉 湘潭 湘乡 襄阳 项城 孝感 孝义 忻州 辛集 新乐
  新密 新民 新泰 新乡 新星 新沂 新余 新郑 信阳 信宜 邢台 荥阳 兴城 兴化 兴宁 兴平 兴仁 兴义 徐州 许昌
  宣城 宣威 旬阳 牙克石 雅安 烟台 延安 延吉 盐城 扬中 扬州 阳春 阳江 阳泉 伊春 伊宁 仪征 宜宾 宜昌 宜城
  宜春 宜都 宜兴 义马 义乌 益阳 银川 应城 英德 鹰潭 营口 永安 永城 永济 永康 永州 余姚 榆林 榆树 禹城
  禹州 玉环 玉林 玉门 玉树 玉溪 沅江 原平 岳阳 云浮 运城 枣阳 枣庄 扎兰屯 湛江 张家港 张家界 张家口 张掖 漳平
  漳州 樟树 长春 长葛 长沙 长垣 长治 招远 昭通 肇东 肇庆 镇江 郑州 枝江 中山 中卫 钟祥 舟山 周口 株洲
  珠海 诸城 诸暨 驻马店 庄河 涿州 资兴 资阳 淄博 子长 自贡 邹城 邹平 遵化 遵义
`.trim().split(/\s+/u));
