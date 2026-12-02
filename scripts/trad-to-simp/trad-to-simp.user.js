// ==UserScript==
// @name         Page Trad→Simp
// @namespace    https://github.com/CoronRing/BESing
// @version      1.0.0
// @description  Offline Traditional Chinese to Standard Simplified Chinese converter (OpenCC data, zero remote calls).
// @author       BESing Team
// @license      MIT
// @match        *://*/*
// @grant        none
// @run-at       document-idle
// ==/UserScript==

(function () {
  'use strict';

  const TradToSimp = {
    id: 'trad-to-simp',
    name: 'Page Trad→Simp',
    version: '1.0.0',
    description: 'Offline Traditional to Standard Simplified Chinese converter with zero remote calls.',
    category: 'Tools',

    // Compiled offline OpenCC T->S tables (Apache-2.0 upstream data from BYVoid/OpenCC):
    // - _BMP_T/_BMP_S: 2,976 BMP 1-to-1 mappings (TSCharacters + safe TW/HK glyph variants)
    // - _EXT_T/_EXT_S: 256 non-BMP CJK Extension mappings
    // - _SHARED_T/_SHARED_S: exclusion sets used to derive strict Traditional/Simplified detectors at runtime
    // - _BASE_P: 499 phrase disambiguation and guard rules (TSPhrases + 著 guards)
    // - _REG_P/_REG_CT/_REG_CS: 838 TW/HK -> Mainland vocabulary mappings (TWPhrasesRev + HKPhrasesRev + 牠/妳/砲)
    _BMP_T: "㑯㑳㑶㓨㘚㜄㜏㠏㥮㩜㩳㩵䁻䃮䊷䋙䋚䋹䋻䍦䎱䙡䜀䝼䥇䥑䥱䦛䦟䯀䰾䱷䱽䲁䲘䴉丟並乾亂亙亞佇佈佔併來侖侶侷俁係俔俠俥俬倀倆倈倉個們倖倫倲偉偑側偵偽傌傑傖傘備傢傭傯傳傴債傷傾僂僅僉僑僕僞僥僨僱價儀儁儂億儈儉儎儐儔儕儘償優儲儷儸儺儻儼兇兌兒兗內兩冊冑冪凈凍凜凱別刪剄則剋剎剗剛剝剮剴創剷劃劄劇劉劊劌劍劏劑劚勁動務勛勝勞勢勩勱勳勵勸勻匭匯匱區協卹卻卽厙厠厤厭厲厴參叄叢吒吳吶呂咼員唄唸問啓啞啟啢喎喚喪喫喬單喲嗆嗇嗊嗎嗚嗩嗶嘆嘍嘓嘔嘖嘗嘜嘩嘮嘯嘰嘵嘸嘽噁噓噚噝噠噥噦噯噲噴噸噹嚀嚇嚌嚐嚕嚙嚥嚦嚨嚮嚲嚳嚴嚶囀囁囂囅囈囉囌囑囪圇國圍園圓圖團垻埡埰執堅堊堖堝堯報場塊塋塏塒塗塚塢塤塵塹墊墜墮墰墳墶墻墾壇壋壎壓壘壙壚壜壞壟壠壢壩壪壯壺壼壽夠夢夥夾奐奧奩奪奬奮奼妝姍姦娛婁婦婭媧媯媰媼媽嫋嫗嫵嫺嫻嫿嬀嬃嬈嬋嬌嬙嬡嬤嬪嬰嬸孃孋孌孫學孿宮寀寢實寧審寫寬寵寶將專尋對導尷屆屍屓屜屢層屨屬岡峯峴島峽崍崑崗崙崢崬嵐嵗嵾嶁嶄嶇嶔嶗嶠嶢嶧嶨嶮嶸嶺嶼嶽巋巒巔巖巰巹帥師帳帶幀幃幓幗幘幟幣幫幬幷幹幾庫廁廂廄廈廎廕廚廝廟廠廡廢廣廩廬廳弒弔弳張強彆彈彌彎彔彙彠彥彫彲彿後徑從徠復徵徹恆恥悅悞悵悶悽惡惱惲惻愛愜愨愴愷愾慄態慍慘慚慟慣慤慪慫慮慳慶慺慼慾憂憊憐憑憒憖憚憤憫憮憲憶懇應懌懍懞懟懣懤懨懲懶懷懸懺懼懾戀戇戔戧戩戰戱戲戶扞拋拚挩挱挾捨捫捱捲掃掄掆掗掙掛採揀揚換揮揯損搖搗搧搵搶摑摜摟摯摳摶摺摻撈撏撐撓撝撟撣撥撫撲撳撻撾撿擁擄擇擊擋擓擔據擠擡擣擬擯擰擱擲擴擷擺擻擼擽擾攄攆攏攔攖攙攛攜攝攢攣攤攪攬敍敎敓敗敘敵數斂斃斆斕斬斷於旂旣昇時晉晝暈暉暘暢暫曄曆曇曉曏曖曠曨曬書會朧朮東枱枴柵柺査桿梔梘條梟梲棄棊棖棗棟棡棧棲棶椏椲楊楓楨業極榘榦榪榮榲榿構槍槓槤槧槨槮槳槶槼樁樂樅樑樓標樞樢樣樧樫樳樸樹樺樿橈橋機橢橫檁檉檔檜檟檢檣檮檯檳檸檻櫃櫓櫚櫛櫝櫞櫟櫥櫧櫨櫪櫫櫬櫱櫳櫸櫻欄欅權欏欒欖欞欽歎歐歟歡歲歷歸歿殘殞殤殨殫殭殮殯殰殲殺殻殼毀毆毿氂氈氌氣氫氬氳氾汎汙決沒沖況泝洩洶浹涇涗涼淒淚淥淨淩淪淵淶淺渙減渢渦測渾湊湞湧湯溈準溝溫溮溳溼滄滅滌滎滙滬滯滲滷滸滻滾滿漁漊漚漢漣漬漲漵漸漿潀潁潑潔潙潚潛潤潯潰潷潿澀澆澇澐澗澠澤澦澩澮澱澾濁濃濄濕濘濚濛濜濟濤濧濫濰濱濺濼濾瀂瀅瀆瀇瀉瀋瀏瀕瀘瀝瀟瀠瀦瀧瀨瀰瀲瀾灃灄灑灕灘灝灡灣灤灧灩災為烏烴無煉煒煙煢煥煩煬煱熅熒熗熱熲熾燁燈燉燒燙燜營燦燬燭燴燶燻燼燾爍爐爛爭爲爺爾牀牆牘牴牽犖犛犢犧狀狹狽猙猶猻獁獃獄獅獎獨獪獫獮獰獱獲獵獷獸獺獻獼玀現琱琺琿瑋瑒瑣瑤瑩瑪瑲璉璡璣璦璫璯環璵璸璽璿瓊瓏瓔瓚甌甕產産畝畢畫異畵當疇疊痙痠痺痾瘂瘋瘍瘓瘞瘡瘧瘮瘲瘺瘻療癆癇癉癒癘癟癡癢癤癥癧癩癬癭癮癰癱癲發皁皚皰皸皺盃盜盞盡監盤盧盪眞眥眾睏睜睞睪瞘瞜瞞瞶瞼矇矓矚矯硃硜硤硨硯碕碩碭碸確碼碽磑磚磠磣磧磯磽磾礄礎礙礦礪礫礬礱祕祿禍禎禕禡禦禪禮禰禱禿秈稅稈稏稜稟種稱穀穇穌積穎穠穡穢穩穫穭窩窪窮窯窵窶窺竄竅竇竈竊竪競筆筍筧筴箇箋箏箚節範築篋篔篠篤篩篳簀簍簑簞簡簣簫簷簹簽簾籃籌籔籙籛籜籟籠籤籩籪籬籮籲粧粵糉糝糞糧糭糰糲糴糶糹糾紀紂約紅紆紇紈紉紋納紐紓純紕紖紗紘紙級紛紜紝紡紬紮細紱紲紳紵紹紺紼紿絀終絃組絅絆絎結絕絛絝絞絡絢給絨絰統絲絳絶絹綁綃綆綈綉綌綏綐綑經綜綞綠綢綣綫綬維綯綰綱網綳綴綵綸綹綺綻綽綾綿緄緇緊緋緑緒緓緔緗緘緙線緝緞締緡緣緦編緩緬緯緱緲練緶緹緻緼縈縉縊縋縐縑縕縗縛縝縞縟縣縧縫縭縮縱縲縳縴縵縶縷縹總績繃繅繆繒織繕繚繞繡繢繩繪繫繭繮繯繰繳繸繹繼繽繾繿纇纈纊續纍纏纓纔纖纘纜缽罃罈罌罎罰罵罷羅羆羈羋羣羥羨義羶習翫翬翹翽耬耮聖聞聯聰聲聳聵聶職聹聽聾肅脅脈脛脣脩脫脹腎腖腡腦腫腳腸膃膕膚膞膠膩膽膾膿臉臍臏臘臚臟臠臢臥臨臺與興舉舊舖舘艙艤艦艫艱艷芻苧茲荊莊莖莢莧華菴菸萇萊萬萴萵葉葒著葤葦葯葷蒐蒓蒔蒕蒞蒼蓀蓆蓋蓮蓯蓴蓽蔔蔘蔞蔣蔥蔦蔭蕁蕆蕎蕒蕓蕕蕘蕢蕩蕪蕭蕷薀薈薊薌薑薔薘薟薦薩薴薵薹薺藍藎藝藥藪藭藴藶藹藺蘀蘄蘆蘇蘊蘋蘚蘞蘢蘭蘺蘿虆處虛虜號虧虯蛺蛻蜆蝕蝟蝦蝨蝸螄螞螢螮螻螿蟄蟈蟎蟣蟬蟯蟲蟶蟻蠁蠅蠆蠍蠐蠑蠔蠟蠣蠨蠱蠶蠻衆衊術衕衚衛衝衞衹袞袷裊裏補裝裡製複褌褘褲褳褸褻襇襉襏襖襝襠襤襪襬襯襲襴覈見覎規覓視覘覡覥覦親覬覯覲覷覺覽覿觀觴觶觸訁訂訃計訊訌討訐訒訓訕訖託記訛訝訟訢訣訥訩訪設許訴訶診註証詁詆詎詐詒詔評詖詗詘詛詞詠詡詢詣試詩詫詬詭詮詰話該詳詵詼詿誄誅誆誇誌認誑誒誕誘誚語誠誡誣誤誥誦誨說説誰課誶誹誼誾調諂諄談諉請諍諏諑諒論諗諛諜諝諞諡諢諤諦諧諫諭諮諱諳諶諷諸諺諼諾謀謁謂謄謅謊謎謐謔謖謗謙謚講謝謠謡謨謫謬謭謳謹謾譁證譎譏譖識譙譚譜譟譫譭譯議譴護譸譽譾讀讅變讋讌讎讒讓讕讖讚讜讞谿豈豎豐豔豬豶貍貓貙貝貞貟負財貢貧貨販貪貫責貯貰貲貳貴貶買貸貺費貼貽貿賀賁賂賃賄賅資賈賊賑賒賓賕賙賚賜賞賠賡賢賣賤賦賧質賫賬賭賰賴賵賺賻購賽賾贄贅贇贈贊贋贍贏贐贓贔贖贗贛贜赬趕趙趨趲跡踐踰踴蹌蹕蹟蹠蹣蹤蹺躂躉躊躋躍躎躑躒躓躕躚躡躥躦躪軀車軋軌軍軑軒軔軛軟軤軫軲軸軹軺軻軼軾較輅輇輈載輊輒輓輔輕輛輜輝輞輟輥輦輩輪輬輯輳輸輻輼輾輿轀轂轄轅轆轉轍轎轔轟轡轢轤辦辭辮辯農迴逕這連週進遊運過達違遙遜遞遠遡適遲遶遷選遺遼邁還邇邊邏邐郟郵鄆鄉鄒鄔鄖鄧鄭鄰鄲鄴鄶鄺酇酈醃醖醜醞醟醣醫醬醱釀釁釃釅釋釐釒釓釔釕釗釘釙針釣釤釦釧釩釵釷釹釺釾鈀鈁鈃鈄鈅鈈鈉鈍鈎鈐鈑鈒鈔鈕鈞鈡鈣鈥鈦鈧鈮鈰鈳鈴鈷鈸鈹鈺鈽鈾鈿鉀鉅鉆鉈鉉鉋鉍鉑鉕鉗鉚鉛鉞鉢鉤鉦鉬鉭鉳鉶鉸鉺鉻鉿銀銃銅銍銑銓銖銘銚銛銜銠銣銥銦銨銩銪銫銬銱銳銷銹銻銼鋁鋃鋅鋇鋌鋏鋒鋙鋝鋟鋣鋤鋥鋦鋨鋩鋪鋭鋮鋯鋰鋱鋶鋸鋼錁錄錆錇錈錏錐錒錕錘錙錚錛錟錠錡錢錦錨錩錫錮錯録錳錶錸錼鍀鍁鍃鍅鍆鍇鍈鍊鍋鍍鍔鍘鍚鍛鍠鍤鍥鍩鍬鍰鍵鍶鍺鍼鍾鎂鎄鎇鎊鎌鎔鎖鎘鎚鎛鎡鎢鎣鎦鎧鎩鎪鎬鎭鎮鎰鎲鎳鎵鎶鎸鎿鏃鏇鏈鏌鏍鏐鏑鏗鏘鏜鏝鏞鏟鏡鏢鏤鏨鏰鏵鏷鏹鏺鏽鐃鐋鐐鐒鐓鐔鐘鐙鐝鐠鐥鐦鐧鐨鐫鐮鐯鐲鐳鐵鐶鐸鐺鐿鑄鑊鑌鑑鑒鑔鑕鑞鑠鑣鑥鑭鑰鑱鑲鑷鑹鑼鑽鑾鑿钁钂長門閂閃閆閈閉開閌閎閏閑閒間閔閘閡閣閤閥閨閩閫閬閭閱閲閶閹閻閼閽閾閿闃闆闇闈闊闋闌闍闐闒闓闔闕闖關闞闠闡闢闤闥陘陝陞陣陰陳陸陽隉隊階隕際隨險隯隱隴隸隻雋雖雙雛雜雞離難雲電霑霢霧霽靂靄靆靈靉靚靜靝靦靨鞏鞝鞦鞽韁韃韆韉韋韌韍韓韙韜韝韞韻響頁頂頃項順頇須頊頌頎頏預頑頒頓頗領頜頡頤頦頭頮頰頲頴頷頸頹頻頽顆題額顎顏顒顓顔願顙顛類顢顥顧顫顬顯顰顱顳顴風颭颮颯颱颳颶颸颺颻颼飀飄飆飈飛飠飢飣飥飩飪飫飭飯飱飲飴飼飽飾飿餃餄餅餈餉養餌餎餏餑餒餓餕餖餘餚餛餜餞餡館餬餱餳餵餶餷餺餼餾餿饁饃饅饈饉饊饋饌饑饒饗饜饞饢馬馭馮馱馳馴馹駁駐駑駒駔駕駘駙駛駝駟駡駢駭駰駱駸駿騁騂騅騌騍騎騏騖騙騤騧騫騭騮騰騶騷騸騾驀驁驂驃驄驅驊驌驍驏驕驗驚驛驟驢驤驥驦驪驫骯髏髒體髕髖髮鬆鬍鬚鬢鬥鬧鬨鬩鬮鬱鬹魎魘魚魛魢魨魯魴魷魺鮁鮃鮊鮋鮍鮎鮐鮑鮒鮓鮚鮜鮝鮞鮣鮦鮪鮫鮭鮮鮳鮶鮺鯀鯁鯇鯉鯊鯒鯔鯕鯖鯗鯛鯝鯡鯢鯤鯧鯨鯪鯫鯰鯴鯷鯽鯿鰁鰂鰃鰆鰈鰉鰌鰍鰏鰐鰒鰓鰛鰜鰟鰠鰣鰥鰧鰨鰩鰭鰮鰱鰲鰳鰵鰷鰹鰺鰻鰼鰾鱂鱅鱈鱉鱒鱔鱖鱗鱘鱝鱟鱠鱣鱤鱧鱨鱭鱯鱷鱸鱺鳥鳧鳩鳬鳲鳳鳴鳶鳾鴆鴇鴉鴒鴕鴛鴝鴞鴟鴣鴦鴨鴯鴰鴴鴷鴻鴿鵁鵂鵃鵐鵑鵒鵓鵜鵝鵠鵡鵪鵬鵮鵯鵰鵲鵷鵾鶄鶇鶉鶊鶓鶖鶘鶚鶡鶥鶩鶪鶬鶯鶲鶴鶹鶺鶻鶼鶿鷀鷁鷂鷄鷉鷊鷓鷖鷗鷙鷚鷥鷦鷫鷯鷲鷳鷴鷸鷹鷺鷽鸂鸇鸊鸌鸏鸕鸘鸚鸛鸝鸞鹵鹹鹺鹼鹽麗麥麩麪麫麯麴麵麼麽黃黌點黨黲黴黶黷黽黿鼂鼉鼕鼴齊齋齎齏齒齔齕齗齙齜齟齠齡齣齦齧齪齬齲齶齷龍龎龐龑龔龕龜鿁鿓",
    _BMP_S: "㑔㑇㐹刾㘎㚯㛣㟆㤘㨫㧐擜䀥鿎䌶䌺䌻䌿䌾䍠䎬䙌䜧䞍䦂鿏䥾䦶䦷䯅鲃䲣䲝鳚鳤鹮丢并干乱亘亚伫布占并来仑侣局俣系伣侠伡私伥俩俫仓个们幸伦㑈伟㐽侧侦伪㐷杰伧伞备家佣偬传伛债伤倾偻仅佥侨仆伪侥偾雇价仪俊侬亿侩俭傤傧俦侪尽偿优储俪㑩傩傥俨凶兑儿兖内两册胄幂净冻凛凯别删刭则克刹刬刚剥剐剀创铲划札剧刘刽刿剑㓥剂㔉劲动务勋胜劳势勚劢勋励劝匀匦汇匮区协恤却即厍厕历厌厉厣参叁丛咤吴呐吕呙员呗念问启哑启唡㖞唤丧吃乔单哟呛啬唝吗呜唢哔叹喽啯呕啧尝唛哗唠啸叽哓呒啴恶嘘㖊咝哒哝哕嗳哙喷吨当咛吓哜尝噜啮咽呖咙向亸喾严嘤啭嗫嚣冁呓啰苏嘱囱囵国围园圆图团坝垭采执坚垩垴埚尧报场块茔垲埘涂冢坞埙尘堑垫坠堕坛坟垯墙垦坛垱埙压垒圹垆坛坏垄垅坜坝塆壮壶壸寿够梦伙夹奂奥奁夺奖奋姹妆姗奸娱娄妇娅娲妫㛀媪妈袅妪妩娴娴婳妫媭娆婵娇嫱嫒嬷嫔婴婶娘㛤娈孙学孪宫采寝实宁审写宽宠宝将专寻对导尴届尸屃屉屡层屦属冈峰岘岛峡崃昆岗仑峥岽岚岁㟥嵝崭岖嵚崂峤峣峄峃崄嵘岭屿岳岿峦巅岩巯卺帅师帐带帧帏㡎帼帻帜币帮帱并干几库厕厢厩厦庼荫厨厮庙厂庑废广廪庐厅弑吊弪张强别弹弥弯录汇彟彦雕彨佛后径从徕复征彻恒耻悦悮怅闷凄恶恼恽恻爱惬悫怆恺忾栗态愠惨惭恸惯悫怄怂虑悭庆㥪戚欲忧惫怜凭愦慭惮愤悯怃宪忆恳应怿懔蒙怼懑㤽恹惩懒怀悬忏惧慑恋戆戋戗戬战戯戏户捍抛拼捝挲挟舍扪挨卷扫抡㧏挜挣挂采拣扬换挥搄损摇捣扇揾抢掴掼搂挚抠抟折掺捞挦撑挠㧑挢掸拨抚扑揿挞挝捡拥掳择击挡㧟担据挤抬捣拟摈拧搁掷扩撷摆擞撸㧰扰摅撵拢拦撄搀撺携摄攒挛摊搅揽叙教敚败叙敌数敛毙敩斓斩断于旗既升时晋昼晕晖旸畅暂晔历昙晓向暧旷昽晒书会胧术东台拐栅拐查杆栀枧条枭棁弃棋枨枣栋㭎栈栖梾桠㭏杨枫桢业极矩干杩荣榅桤构枪杠梿椠椁椮桨椢椝桩乐枞梁楼标枢㭤样榝㭴桪朴树桦椫桡桥机椭横檩柽档桧槚检樯梼台槟柠槛柜橹榈栉椟橼栎橱槠栌枥橥榇蘖栊榉樱栏榉权椤栾榄棂钦叹欧欤欢岁历归殁残殒殇㱮殚僵殓殡㱩歼杀壳壳毁殴毵牦毡氇气氢氩氲泛泛污决没冲况溯泄汹浃泾涚凉凄泪渌净凌沦渊涞浅涣减沨涡测浑凑浈涌汤沩准沟温浉涢湿沧灭涤荥汇沪滞渗卤浒浐滚满渔溇沤汉涟渍涨溆渐浆潨颍泼洁沩㴋潜润浔溃滗涠涩浇涝沄涧渑泽滪泶浍淀㳠浊浓㳡湿泞溁蒙浕济涛㳔滥潍滨溅泺滤澛滢渎㲿泻沈浏濒泸沥潇潆潴泷濑弥潋澜沣滠洒漓滩灏㳕湾滦滟滟灾为乌烃无炼炜烟茕焕烦炀㶽煴荧炝热颎炽烨灯炖烧烫焖营灿毁烛烩㶶熏烬焘烁炉烂争为爷尔床墙牍抵牵荦牦犊牺状狭狈狰犹狲犸呆狱狮奖独狯猃狝狞㺍获猎犷兽獭献猕猡现雕珐珲玮玚琐瑶莹玛玱琏琎玑瑷珰㻅环玙瑸玺璇琼珑璎瓒瓯瓮产产亩毕画异画当畴叠痉酸痹疴痖疯疡痪瘗疮疟瘆疭瘘瘘疗痨痫瘅愈疠瘪痴痒疖症疬癞癣瘿瘾痈瘫癫发皂皑疱皲皱杯盗盏尽监盘卢荡真眦众困睁睐睾眍䁖瞒瞆睑蒙眬瞩矫朱硁硖砗砚埼硕砀砜确码䂵硙砖硵碜碛矶硗䃅硚础碍矿砺砾矾砻秘禄祸祯祎祃御禅礼祢祷秃籼税秆䅉棱禀种称谷䅟稣积颖秾穑秽稳获穞窝洼穷窑窎窭窥窜窍窦灶窃竖竞笔笋笕䇲个笺筝札节范筑箧筼筿笃筛筚箦篓蓑箪简篑箫檐筜签帘篮筹䉤箓篯箨籁笼签笾簖篱箩吁妆粤粽糁粪粮粽团粝籴粜纟纠纪纣约红纡纥纨纫纹纳纽纾纯纰纼纱纮纸级纷纭纴纺䌷扎细绂绁绅纻绍绀绋绐绌终弦组䌹绊绗结绝绦绔绞络绚给绒绖统丝绛绝绢绑绡绠绨绣绤绥䌼捆经综缍绿绸绻线绶维绹绾纲网绷缀彩纶绺绮绽绰绫绵绲缁紧绯绿绪绬绱缃缄缂线缉缎缔缗缘缌编缓缅纬缑缈练缏缇致缊萦缙缢缒绉缣缊缞缚缜缟缛县绦缝缡缩纵缧䌸纤缦絷缕缥总绩绷缫缪缯织缮缭绕绣缋绳绘系茧缰缳缲缴䍁绎继缤缱䍀颣缬纩续累缠缨才纤缵缆钵䓨坛罂坛罚骂罢罗罴羁芈群羟羡义膻习玩翚翘翙耧耢圣闻联聪声耸聩聂职聍听聋肃胁脉胫唇修脱胀肾胨脶脑肿脚肠腽腘肤䏝胶腻胆脍脓脸脐膑腊胪脏脔臜卧临台与兴举旧铺馆舱舣舰舻艰艳刍苎兹荆庄茎荚苋华庵烟苌莱万荝莴叶荭着荮苇药荤搜莼莳蒀莅苍荪席盖莲苁莼荜卜参蒌蒋葱茑荫荨蒇荞荬芸莸荛蒉荡芜萧蓣蕰荟蓟芗姜蔷荙莶荐萨苧䓓苔荠蓝荩艺药薮䓖蕴苈蔼蔺萚蕲芦苏蕴苹藓蔹茏兰蓠萝蔂处虚虏号亏虬蛱蜕蚬蚀猬虾虱蜗蛳蚂萤䗖蝼螀蛰蝈螨虮蝉蛲虫蛏蚁蚃蝇虿蝎蛴蝾蚝蜡蛎蟏蛊蚕蛮众蔑术同胡卫冲卫只衮夹袅里补装里制复裈袆裤裢褛亵裥裥袯袄裣裆褴袜摆衬袭襕核见觃规觅视觇觋觍觎亲觊觏觐觑觉览觌观觞觯触讠订讣计讯讧讨讦讱训讪讫托记讹讶讼䜣诀讷讻访设许诉诃诊注证诂诋讵诈诒诏评诐诇诎诅词咏诩询诣试诗诧诟诡诠诘话该详诜诙诖诔诛诓夸志认诳诶诞诱诮语诚诫诬误诰诵诲说说谁课谇诽谊訚调谄谆谈诿请诤诹诼谅论谂谀谍谞谝谥诨谔谛谐谏谕咨讳谙谌讽诸谚谖诺谋谒谓誊诌谎谜谧谑谡谤谦谥讲谢谣谣谟谪谬谫讴谨谩哗证谲讥谮识谯谭谱噪谵毁译议谴护诪誉谫读谉变詟䜩雠谗让谰谶赞谠谳溪岂竖丰艳猪豮狸猫䝙贝贞贠负财贡贫货贩贪贯责贮贳赀贰贵贬买贷贶费贴贻贸贺贲赂赁贿赅资贾贼赈赊宾赇赒赉赐赏赔赓贤卖贱赋赕质赍账赌䞐赖赗赚赙购赛赜贽赘赟赠赞赝赡赢赆赃赑赎赝赣赃赪赶赵趋趱迹践逾踊跄跸迹跖蹒踪跷跶趸踌跻跃䟢踯跞踬蹰跹蹑蹿躜躏躯车轧轨军轪轩轫轭软轷轸轱轴轵轺轲轶轼较辂辁辀载轾辄挽辅轻辆辎辉辋辍辊辇辈轮辌辑辏输辐辒辗舆辒毂辖辕辘转辙轿辚轰辔轹轳办辞辫辩农回径这连周进游运过达违遥逊递远溯适迟绕迁选遗辽迈还迩边逻逦郏邮郓乡邹邬郧邓郑邻郸邺郐邝酂郦腌酝丑酝蒏糖医酱酦酿衅酾酽释厘钅钆钇钌钊钉钋针钓钐扣钏钒钗钍钕钎䥺钯钫钘钭钥钚钠钝钩钤钣钑钞钮钧钟钙钬钛钪铌铈钶铃钴钹铍钰钸铀钿钾巨钻铊铉铇铋铂钷钳铆铅钺钵钩钲钼钽锫铏铰铒铬铪银铳铜铚铣铨铢铭铫铦衔铑铷铱铟铵铥铕铯铐铞锐销锈锑锉铝锒锌钡铤铗锋铻锊锓铘锄锃锔锇铓铺锐铖锆锂铽锍锯钢锞录锖锫锩铔锥锕锟锤锱铮锛锬锭锜钱锦锚锠锡锢错录锰表铼镎锝锨锪钫钔锴锳炼锅镀锷铡钖锻锽锸锲锘锹锾键锶锗针钟镁锿镅镑镰镕锁镉锤镈镃钨蓥镏铠铩锼镐镇镇镒镋镍镓鿔镌镎镞旋链镆镙镠镝铿锵镗镘镛铲镜镖镂錾镚铧镤镪䥽锈铙铴镣铹镦镡钟镫镢镨䦅锎锏镄镌镰䦃镯镭铁镮铎铛镱铸镬镔鉴鉴镲锧镴铄镳镥镧钥镵镶镊镩锣钻銮凿镢镋长门闩闪闫闬闭开闶闳闰闲闲间闵闸阂阁合阀闺闽阃阆闾阅阅阊阉阎阏阍阈阌阒板暗闱阔阕阑阇阗阘闿阖阙闯关阚阓阐辟阛闼陉陕升阵阴陈陆阳陧队阶陨际随险陦隐陇隶只隽虽双雏杂鸡离难云电沾霡雾霁雳霭叇灵叆靓静靔腼靥巩绱秋鞒缰鞑千鞯韦韧韨韩韪韬鞲韫韵响页顶顷项顺顸须顼颂颀颃预顽颁顿颇领颌颉颐颏头颒颊颋颕颔颈颓频颓颗题额颚颜颙颛颜愿颡颠类颟颢顾颤颥显颦颅颞颧风飐飑飒台刮飓飔飏飖飕飗飘飙飚飞饣饥饤饦饨饪饫饬饭飧饮饴饲饱饰饳饺饸饼糍饷养饵饹饻饽馁饿馂饾余肴馄馃饯馅馆糊糇饧喂馉馇馎饩馏馊馌馍馒馐馑馓馈馔饥饶飨餍馋馕马驭冯驮驰驯驲驳驻驽驹驵驾骀驸驶驼驷骂骈骇骃骆骎骏骋骍骓骔骒骑骐骛骗骙䯄骞骘骝腾驺骚骟骡蓦骜骖骠骢驱骅骕骁骣骄验惊驿骤驴骧骥骦骊骉肮髅脏体髌髋发松胡须鬓斗闹哄阋阄郁鬶魉魇鱼鱽鱾鲀鲁鲂鱿鲄鲅鲆鲌鲉鲏鲇鲐鲍鲋鲊鲒鲘鲞鲕䲟鲖鲔鲛鲑鲜鲓鲪鲝鲧鲠鲩鲤鲨鲬鲻鲯鲭鲞鲷鲴鲱鲵鲲鲳鲸鲮鲰鲶鲺鳀鲫鳊鳈鲗鳂䲠鲽鳇䲡鳅鲾鳄鳆鳃鳁鳒鳑鳋鲥鳏䲢鳎鳐鳍鳁鲢鳌鳓鳘鲦鲣鲹鳗鳛鳔鳉鳙鳕鳖鳟鳝鳜鳞鲟鲼鲎鲙鳣鳡鳢鲿鲚鳠鳄鲈鲡鸟凫鸠凫鸤凤鸣鸢䴓鸩鸨鸦鸰鸵鸳鸲鸮鸱鸪鸯鸭鸸鸹鸻䴕鸿鸽䴔鸺鸼鹀鹃鹆鹁鹈鹅鹄鹉鹌鹏鹐鹎雕鹊鹓鹍䴖鸫鹑鹒鹋鹙鹕鹗鹖鹛鹜䴗鸧莺鹟鹤鹠鹡鹘鹣鹚鹚鹢鹞鸡䴘鹝鹧鹥鸥鸷鹨鸶鹪鹔鹩鹫鹇鹇鹬鹰鹭鸴㶉鹯䴙鹱鹲鸬鹴鹦鹳鹂鸾卤咸鹾碱盐丽麦麸面面曲曲面么么黄黉点党黪霉黡黩黾鼋鼌鼍冬鼹齐斋赍齑齿龀龁龂龅龇龃龆龄出龈啮龊龉龋腭龌龙厐庞䶮龚龛龟䜤鿒",
    _EXT_T: "㗲㜢㠣㺏䁪䓣䡵䥕䧢䮄僤勣嗰嚧埨塸塿墠壗娙孻嵽巘廞彄晛暐曥朥桱梜橯櫍欓浿湋漍潕澫濆灒灙熰燀燖璊璕璗瓅瓛睍礐篢篸籅紃紞絪絺綄綎綖綝綡綧綪縯繶繻纁纆纕膢蒍蔄蔯蔿蘟虉蝀蟳襀訏詀詝詪詷諓諟諲諴謏譓譞軏軝輄輋輗輮輶鄩鄳醲釴釿鈇鉊鉝鉥鉧鉮鉷銈銶鋐鋗鋹錀錞錤鍭鎓鎝鏏鏻鐄鐇鐍鐏鐩鐽鑪闉闑隑隤隮頍頔頠頫頵顗餗餸饘馼駃駉駓駪駼騄騊騑騞騠騱騵驎魟鮀鮆鮈鮟鮠鮡鮸鯻鰊鰤鰶鱀鱇鱚鱲鵏鵟鶠鶱鷟鷭鸑麬麳齘齮齯齼𠁞𠗣𡃕𡅏𡑍𡑭𡓾𡔖𡞵𡠹𡢃𡮉𡮣𡳳𡻕𡾱𢣚𢶫𢹿𣈶𣙎𣞻𣠩𣠲𣯶𣾷𤁣𤅶𤓩𤪺𤫩𤳸𥊝𥌃𥕥𥖅𥗽𥢢𥸠𥼽𦘧𦣎𦪙𧜗𧜵𧝞𧟀𧩙𧵳𧶧𨊰𨊸𨋢𨤻𨦫𨧀𨧜𨨏𨭆𨭎𨯅𩞯𩠴𩣑𩶘𰻞",
    _EXT_S: "𠵾𡞱𫵷𤠋𥇢𬜯𫟦𬭯𨸟𫠊𫢸𪟝𠮶𠰷𫭢𫭟𪣻𫮃𡋤𫰛𡥧𫶇𪩘𫷷𫸩𬀪𬀩𣆐𦛨𣐕𬂩𣓿𬃊𣗋𬇙𣲗𬇹𣲘𬇕𣸣𪷽𣺼𬉼𬊤𬊈𫞩𬍤𬍡𬍛𤩽𪾢𬒈𬕂𥮾𥫣𬘓𬘘𬘡𫄨𬘫𬘩𫄧𬘭𫟅𬘯𬘬𬙂𫄷𦈡𫄸𬙊𬙋𦝼𫇭𬜬𫈟𫇭𦻕𬟁𬟽𫊻𫌀𬣙𧮪𬣞𬣳𫍣𬣡𬤊𬤇𫍯𫍲𬤝𫍽𫐄𬨂𨐈𪨶𫐐𫐓𬨎𬩽𫑡𬪩𬬩𬬱𫓧𬬿𫟷𬬸𬭁𬬹𫟹𫓯𨱇𬭎𫓶𬬮𬬭𬭚𫓹𬭤𬭩𨱏𬭬𬭸𨱑𫔍𫔎𨱔𬭼𫟼𬬻𬮱𫔶𬮿𬯎𬯀𫠆𬱖𬱟𫖯𫖳𫖮𫗧𩠌𫗴𫘜𫘝𬳶𬳵𬳽𬳿𫘧𫘦𬴂𬴃𫘨𫘬𫘪𬴊𫚉𬶍𫚖𬶋𩽾𬶏𬶐𩾃𬶟𬶠𫚕𬶭𬶨𩾌𬶮𫚭𬷕𫛭𬸘𬸣𬸦𬸪𬸚𤿲𪎌𬹼𬺈𫠜𬺓𠀾㓆𠴛𠲥𫭼𡋗𡋀𡍣㛟㛿㛠𡭜𡭬𡳃岁㟜𢘝𢫞𢬦暅㭣𣘓𣞎𣑶毶㳢𣺽𣷷𤊰㻘㻏𤳄𥅿𥅘𥐰𥐯𬒗䅪𥮋𥹥𡳒𦟗䑽䘞䙊䘛𧝧䜥䞌䞎䢀䢁䢂𨤰䦀𬭊䦁𬭛𬭶𬭳䥿䭪𩠠䯃䲞𰻝",
    _SHARED_T: "乾夥於緼繫苧著藴蘋輼醖鍾餘麼麽",
    _SHARED_S: "㐹万丑丰么于云亘仆价伙余佛佣俊修僵克党冢冬准凌几凶出划刮制千升卜占即卷厂厘只台叶吁吃合吊同后向呆周咨咸咽哄唇喂噪回困坏埼夸奸姜娘家尸局岩岳巨布帘席干幸广庵弦彩征御志念恤愈愿戚扇才扎托扣折抬抵拐拼挂挨挲挽捆捍据搜教斗旋旗既昆暗曲札朱朴杆杠杯杰松板极柜查栗核梁棋棱檐欲污沈沾泄泛注涂涌淀游溪溯漓潨熏狸玩璇症痹皂真着睾矩确私秋种筑糊糖系累胄胜胡腊腌膻致舍芸苔苧苹范荐蒙蓑蔑虫蚝蜡蝎表谷跖踊辟适逾郁酸采里雇雕面飧",
    _BASE_P: "一坏>一坯|一目瞭然>一目了然|七逕>七迳|上逕>上迳|上鍊>上链|不瞭解>不了解|专著|么麼>幺麽|么麽>幺麽|九逕山>九迳山|乾亨|乾佑縣>乾佑县|乾元|乾化三年|乾化二年|乾化五年|乾化元年|乾化四年|乾化年間>乾化年间|乾卦|乾嘉|乾圖>乾图|乾坤|乾坤一擲>乾坤一掷|乾坤再造|乾坤大挪移|乾宅|乾安縣>乾安县|乾安鎮>乾安镇|乾定|乾寧>乾宁|乾封|乾州|乾德|乾斷>乾断|乾斷食>干断食|乾旦|乾明|乾曜|乾清宮>乾清宫|乾盛世|乾祐|乾符|乾統>乾统|乾綱>乾纲|乾縣>乾县|乾興>乾兴|乾象|乾造|乾道|乾闥婆>乾闼婆|乾陵|乾隆|乾隆年間>乾隆年间|乾隆皇帝|二噁英>二𫫇英|以免藉口>以免借口|伟著|佳著|偉著>伟著|傢俱>家具|允祕|八濛山|其陰多蒐>其阴多蒐|凌藉>凌借|函覆>函复|剋架|剋毒|千鍾粟>千锺粟|卓著|南氾|南逕>南迳|原著|反反覆覆>反反复复|反覆>反复|反覆思維>反复思维|反覆思量>反复思量|反覆性>反复性|合著|合著者|名著|名覆金甌>名复金瓯|吳祕>吴祕|吳育昇>吴育昇|哪吒|回覆>回复|土坏>土坯|土著|坏土>坯土|坏子>坯子|坏布>坯布|坏戶>坯户|墨沈沈>墨沉沉|壺裏乾坤>壶里乾坤|夥多|夥頤>夥颐|大目乾連冥間救母變文>大目乾连冥间救母变文|大著|宏著|宫商角徵羽|專著>专著|尼乾子|尼乾陀|巨著|年釐|幺麼>幺麽|幺麼小丑>幺麽小丑|幺麼小醜>幺麽小丑|康乾|張昇>张昇|張法乾>张法乾|彰著|彷彿>仿佛|後梁乾化>后梁乾化|徐胤昇|復甦>复苏|徵弦|徵絃>徵弦|徵羽摩柯|徵聲>徵声|徵調>徵调|徵音|恶名昭著|惡名昭著>恶名昭著|意志消沈>意志消沉|慰藉着|憑藉>凭借|憑藉着>凭借着|懷釐>怀釐|手鍊>手链|打坏>打坯|扞格|扭轉乾坤>扭转乾坤|批覆>批复|找藉口>找借口|折戟沈沙>折戟沉沙|折戟沈河>折戟沉河|拉坏>拉坯|拉鍊>拉链|拉鍊工程>拉链工程|拙著|拜覆>拜复|挨剋|捏坏>捏坯|撰著|擊沈>击沉|據瞭解>据了解|新著|於世成|於乎|於仲完|於倫>於伦|於其一|於則>於则|於勇明|於呼哀哉|於單>於单|於坦|於崇文|於忠祥|於惟一|於戲>於戏|於敖|於梨華>於梨华|於清言|於潛>於潜|於琳|於穆|於竹屋|於菟|於邑|於陵子|旋乾轉坤>旋乾转坤|旋轉乾坤>旋转乾坤|旋轉乾坤之力>旋转乾坤之力|旧著|明瞭>明了|明覆>明复|昏沈>昏沉|春蒐|春釐|昭著|显著|显著标志|显著特征|暗沈沈>暗沉沉|書中自有千鍾粟>书中自有千锺粟|朝乾夕惕|木吒|李乾德|李昇|李昇勳>李昇勋|李澤鉅>李泽钜|李祕|李鍊福>李链福|李鍾郁>李锺郁|束脩|東氾>东氾|校著|梁乾化|梁昇卿|梁章鉅>梁章钜|楊聯陞>杨联陞|樊於期|死氣沈沈>死气沉沉|段脩|毛坏>毛坯|水逕>水迳|氾勝之>氾胜之|氾南|氾國>氾国|氾水|沈下>沉下|沈不住氣>沉不住气|沈住氣>沉住气|沈冤>沉冤|沈厚>沉厚|沈吟>沉吟|沈寂>沉寂|沈得住氣>沉得住气|沈思>沉思|沈思往事>沉思往事|沈悶>沉闷|沈沒>沉没|沈沒成本>沉没成本|沈浮>沉浮|沈浸>沉浸|沈浸於>沉浸于|沈淪>沉沦|沈湎>沉湎|沈湎酒色>沉湎酒色|沈溺>沉溺|沈滯>沉滞|沈滯性>沉滞性|沈澱>沉淀|沈澱出來>沉淀出来|沈澱劑>沉淀剂|沈澱法>沉淀法|沈澱物>沉淀物|沈濁>沉浊|沈甸甸>沉甸甸|沈痛>沉痛|沈痼>沉痼|沈痾>沉疴|沈睡>沉睡|沈睡不醒>沉睡不醒|沈砂池>沉砂池|沈積>沉积|沈積岩>沉积岩|沈積石>沉积石|沈筒>沉筒|沈船>沉船|沈落>沉落|沈迷>沉迷|沈迷不醒>沉迷不醒|沈醉>沉醉|沈重>沉重|沈降>沉降|沈陷>沉陷|沈靜>沉静|沈靜下來>沉静下来|沈香>沉香|沈鬱>沉郁|沈魚落雁>沉鱼落雁|沈默>沉默|沈默不語>沉默不语|沈默寡言>沉默寡言|沙逕>沙迳|河逕>河迳|流徵|浪蕩乾坤>浪荡乾坤|浮沈>浮沉|海哩>海里|深沈>深沉|深沈不露>深沉不露|溫昇豪>温昇豪|滑藉>滑借|烏昇>乌昇|烏沈沈>乌沉沉|烏逕>乌迳|狐藉虎威>狐借虎威|王彥昇>王彦昇|珍珠項鍊>珍珠项链|甚夥|甚鉅>甚钜|甦生>苏生|甦醒>苏醒|申昇勳>申昇勋|申覆>申复|畢昇>毕昇|盧象昇>卢象昇|目劄|瞭如>了如|瞭如指掌>了如指掌|瞭然>了然|瞭然於心>了然于心|瞭若指掌>了若指掌|瞭解>了解|瞭解到>了解到|破釜沈舟>破釜沉舟|磚坏>砖坯|示覆>示复|社逕>社迳|祕丕笈|祕彭祖|祕瓊>祕琼|祝釐|稟覆>禀复|竺乾|答覆>答复|篤麼>笃麽|簡單明瞭>简单明了|籌畫>筹划|素藉>素借|編著>编著|编著|耳沈>耳沉|肉脩|肘手鍊足>肘手链足|胤祕|脩敬|脩炳|脩脡|脩脯|脩金|脫坏>脱坯|腶脩|臭名昭著|舊著>旧著|英哩>英里|茅蒐|茵藉>茵借|萬鍾>万锺|落雁沈魚>落雁沉鱼|著书|著于|著作|著作权|著作權>著作权|著史|著名|著式|著录|著志|著成|著效|著文|著於>著于|著書>著书|著有|著白|著称|著称于世|著稱>著称|著稱於世>著称于世|著績>著绩|著绩|著者|著譯>著译|著译|著述|著錄>著录|蒐于紅>蒐于红|蒐於紅>蒐于红|蒐狩|蒐獮>蒐狝|蒐獵>蒐猎|蒐田|蒐畋|蒐苗|蒜薹|蔣昇>蒋昇|蕓薹>芸薹|蕭乾>萧乾|藉代>借代|藉以>借以|藉助>借助|藉助於>借助于|藉卉>借卉|藉口>借口|藉喻>借喻|藉寇兵>借寇兵|藉寇兵齎盜糧>借寇兵赍盗粮|藉手>借手|藉據>借据|藉故>借故|藉故推辭>借故推辞|藉方>借方|藉條>借条|藉槁>借槁|藉機>借机|藉此>借此|藉此機會>借此机会|藉甚>借甚|藉由>借由|藉着>借着|藉端>借端|藉端生事>借端生事|藉箸代籌>借箸代筹|藉草枕塊>借草枕块|藉詞>借词|藉讀>借读|藉資>借资|袁祕|袖裏乾坤>袖里乾坤|袷袢|製坏>制坯|覆信>复信|覆呈>复呈|覆命>复命|覆墓>复墓|覆帳>复帐|覆按>复按|覆文>复文|覆校>复校|覆電>复电|見覆>见复|角徵|角徵羽|計畫>计划|論著>论著|譯著>译著|變徵>变徵|變徵之聲>变徵之声|變徵之音>变徵之音|论著|译著|谿工|赤石逕>赤石迳|踅門瞭戶>踅门了户|躪藉>躏借|載沈載浮>载沉载浮|載浮載沈>载浮载沉|辛祕|逆釐|逕口>迳口|逕聯>迳联|逕頭>迳头|遗著|遺著>遗著|郭子乾|酒逢知己千鍾少>酒逢知己千锺少|醞藉>酝借|重覆>重复|金吒|金昇玟|金鍊>金链|鈞覆>钧复|鉅子>钜子|鉅萬>钜万|鉅著>巨著|鉅防>钜防|鉸鍊>铰链|銀鍊>银链|鋼坏>钢坯|錢鍾書>钱锺书|鍊墜>链坠|鍊子>链子|鍊形>链形|鍊條>链条|鍊錘>链锤|鍊鎖>链锁|鍛鍾>锻锺|鍾繇>锺繇|鍾萬梅>锺万梅|鍾重發>锺重发|鍾鍛>锺锻|鍾馗>锺馗|鎖鍊>锁链|鐵鍊>铁链|鑽石項鍊>钻石项链|鑿坏>凿坯|閻鶴昇>阎鹤昇|陰沈>阴沉|陰沈沈>阴沉沉|陰陰沈沈>阴阴沉沉|陳志昇>陈志昇|陳昇>陈昇|陶坏>陶坯|雁杳魚沈>雁杳鱼沉|電覆>电复|韓昇延>韩昇延|項鍊>项链|頸鍊>颈链|顛乾倒坤>颠乾倒坤|顛倒乾坤>颠倒乾坤|顧藉>顾借|顯著>显著|顯著標志>显著标志|顯著特徵>显著特征|魏徵|魚沈雁杳>鱼沉雁杳|鴻篇鉅著>鸿篇巨著|鸿篇巨著|麪坏兒>面坯儿|麼些族>麽些族|黃鍾公>黄锺公|黑沈沈>黑沉沉|龔昇>龚昇",
    _REG_P: "A型肝炎>甲型肝炎|A肝>甲肝|BMW集團>宝马集团|B型肝炎>乙型肝炎|B肝>乙肝|C型肝炎>丙型肝炎|C肝>丙肝|D型肝炎>丁型肝炎|D肝>丁肝|E型肝炎>戊型肝炎|E肝>戊肝|PN接面>PN结|SQL隱碼攻擊>SQL注入|三極體>三极管|下拉式清單>下拉列表|丙胺酸>丙氨酸|丟擲>抛出|中介軟體>中间件|丹尼·波爾>丹尼·博伊尔|丹尼·鮑伊>丹尼·博伊尔|主機板>主板|主程式>主程序|主開機記錄>主引导记录|乙太網>以太网|乙太網路>以太网|乙太網路由器>以太网路由器|乙太網路路由器>以太网路由器|乙醯胺酚>对乙酰氨基酚|乳酪>奶酪|二極體>二极管|互動>交互|互動式>交互式|亞塞拜然>阿塞拜疆|亮胺酸>亮氨酸|人工智慧>人工智能|介面>界面|介面卡>适配器|代謝症候群>代谢综合征|伊利諾>伊利诺伊|伊利諾州>伊利诺伊州|伊力·卡山>伊利亚·卡赞|伊波拉>埃博拉|伺服器>服务器|佇列>队列|位元>比特|位元率>比特率|位元組>字节|位元速率>码率|位址>地址|位址列>地址栏|低階>低级|佐治·古尼>乔治·克鲁尼|佛漢·威廉斯>沃恩·威廉斯|佛瑞>福雷|作業系統>操作系统|使用者>用户|使用者名稱>用户名|來電轉接>呼叫转移|例項>实例|保羅·夏傑斯>保罗·哈吉斯|保羅·海吉斯>保罗·哈吉斯|保羅·湯馬士·安德遜>保罗·托马斯·安德森|停用>禁用|偵錯>调试|偵錯程式>调试器|傅立葉>傅里叶|傳送>发送|傷心小棧>红心大战|價效比>性价比|優先順序>优先级|儲存>保存|元件>组件|光碟>光盘|光碟機>光驱|克林·伊斯威特>克林特·伊斯特伍德|克羅埃西亞>克罗地亚|克萊門第>克莱门蒂|克里斯多福·諾蘭>克里斯托弗·诺兰|入口網站>门户网站|內建>内置|內碼表>代码页|全域性>全局|全形>全角|全球資訊網>万维网|冰棒>冰棍|冷盤>凉菜|凱吉>凯奇|凱文·科斯納>凯文·科斯特纳|凱薩琳·畢格羅>凯瑟琳·毕格罗|函式>函数|函數語言程式設計>函数式编程|刀鋒伺服器>刀片服务器|分割槽>分区|分散式>分布式|分時多工>时分复用|分時多重進接>时分多址|分碼多重進接>码分多址|分空間多重進接>空分多址|分頻多工>频分复用|分頻多重進接>频分多址|列印>打印|列支敦斯登>列支敦士登|列舉>枚举|利蓋悌>利盖蒂|前處理器>预处理器|剪下>剪切|剪貼簿>剪贴板|副檔名>扩展名|加彭>加蓬|勞勃·懷斯>罗伯特·怀斯|勞勃·班頓>罗伯特·本顿|勞勃·瑞福>罗伯特·雷德福|包羅定>鲍罗丁|北卡羅萊納>北卡罗来纳|北卡羅萊納州>北卡罗来纳州|北馬利安納>北马里亚纳|北馬利安納群島>北马里亚纳群岛|匯入>导入|匯出>导出|匯流排>总线|區域性>局部|區域網>局域网|千里達及托巴哥>特立尼达和多巴哥|半形>半角|南卡羅萊納>南卡罗来纳|南卡羅萊納州>南卡罗来纳州|占士·金馬倫>詹姆斯·卡梅隆|卡達>卡塔尔|印表機>打印机|即時>实时|厄利垂亞>厄立特里亚|厄瓜多>厄瓜多尔|原始檔>源文件|原始碼>源代码|原生代碼>本地代码|參數列>参数表|取樣>采样|取樣率>采样率|叢集>集群|古利姆·迪托路>吉列尔莫·德尔托罗|叮叮噹>丁丁当|叮叮噹噹>丁丁当当|叮噹>丁当|史他汀類>他汀类|史克里亞賓>斯克里亚宾|史卡拉第>斯卡拉蒂|史托克豪森>施托克豪森|史提夫·麥昆>史蒂夫·麦奎因|史提芬·史匹堡>斯蒂芬·斯皮尔伯格|史特勞斯>施特劳斯|史特拉汶斯基>斯特拉文斯基|史瓦濟蘭>斯威士兰|史蒂芬·史匹柏>斯蒂芬·斯皮尔伯格|史麥塔納>斯美塔那|吉勒摩·戴托羅>吉列尔莫·德尔托罗|吉布地>吉布堤|吉里巴斯>基里巴斯|名字空間>命名空间|名稱空間>命名空间|吐瓦魯>图瓦卢|向量>矢量|呼叫>调用|命令列>命令行|咖哩>咖喱|哈薩克>哈萨克斯坦|哥斯大黎加>哥斯达黎加|唐氏症>唐氏综合征|啟用>激活|喬治·克隆尼>乔治·克鲁尼|喬治亞共和國>格鲁吉亚共和国|喬治亞州>佐治亚州|單核心>宏内核|嘉芙蓮·碧格露>凯瑟琳·毕格罗|回撥>回调|圖示>图标|土庫曼>土库曼斯坦|坦尚尼亞>坦桑尼亚|型別>类型|埠>端口|執行檔>可执行文件|執行程式>运行程序|執行緒>线程|執行長>首席执行官|基斯杜化·路蘭>克里斯托弗·诺兰|堆疊>堆栈|場效電晶體>场效应管|塑膠>塑料|塔吉克>塔吉克斯坦|塞席爾>塞舌尔|塞普勒斯>塞浦路斯|夏農>香农|外掛>插件|外接>外置|外部索引鍵>外键|多囊性卵巢症候群>多囊卵巢综合征|多型>多态|多執行緒>多线程|多尼采第>多尼采蒂|多工>多任务|多明尼加>多米尼加|大腸激躁症>肠易激综合征|大衛·連>大卫·利恩|天冬胺酸>天冬氨酸|天冬醯胺>天冬酰胺|天門冬胺酸>天门冬氨酸|天門冬醯胺>天门冬酰胺|太空梭>航天飞机|失智症>痴呆症|奇連·伊士活>克林特·伊斯特伍德|奇雲·高士拿>凯文·科斯特纳|奈及利亞>尼日利亚|奈米>纳米|奧克拉荷馬>俄克拉何马|奧克拉荷馬城>俄克拉何马城|奧克拉荷馬州>俄克拉何马州|奧克拉荷馬市>俄克拉何马市|奧利佛·史東>奥利弗·斯通|奧利華·史東>奥利弗·斯通|奧勒岡>俄勒冈|奧勒岡州>俄勒冈州|奧福>奥尔夫|好市多>开市客|好市多公司>开市客公司|妥瑞氏症>抽动秽语综合征|妥瑞症>抽动秽语综合征|威廉·佛烈金>威廉·弗莱德金|威廉·佛雷金>威廉·弗莱德金|威斯康辛>威斯康星|威斯康辛州>威斯康星州|嬌生公司>强生公司|子程式>子程序|子行程>子进程|子音>辅音|字串>字符串|字元>字符|字元集>字符集|字型>字体|字型檔>字库|字尾>后缀|字首>前缀|存取>访问|存檔>存盘|孟德爾頌>门德尔松|安地卡及巴布達>安提瓜和巴布达|安比西林>氨苄西林|安莫西林>阿莫西林|安裝程式>安装程序|宏都拉斯>洪都拉斯|宕機>死机|定址>寻址|客戶支援>客户支持|宣告>声明|密芝根>密歇根|密芝根州>密歇根州|密西根>密歇根|密西根州>密歇根州|實體地址>物理地址|實體記憶體>物理内存|寫程式>写程序|寬頻>宽带|寮人民民主共和國>老挝人民民主共和国|寮國>老挝|寶僑>宝洁|寶僑公司>宝洁公司|專案>项目|對乙醯胺基酚>对乙酰氨基酚|對映>映射|對話方塊>对话框|小程式>小程序|尚比亞>赞比亚|尤拉>欧拉|尼日>尼日尔|巢狀>嵌套|工作列>任务栏|工作管理員>任务管理器|巨集>宏|巨集函式>宏函数|巨集呼叫>宏调用|巨集命令>宏命令|巨集定義>宏定义|巨集展開>宏展开|巨集指令>宏指令|巨集替換>宏替换|巨集程式設計>宏编程|巨集處理>宏处理|巨集語言>宏语言|巴布亞紐幾內亞>巴布亚新几内亚|巴貝多>巴巴多斯|巴金森氏症>帕金森病|市場行銷>市场营销|布列敦>布雷顿|布列敦森林>布雷顿森林|布列敦森林制度>布雷顿森林体系|布吉納法索>布基纳法索|布拉姆斯>勃拉姆斯|布林>布尔|布瑞頓>布里顿|布萊德·彼特>布拉德·皮特|布萊茲>布列兹|帕金森氏症>帕金森病|帛琉>帕劳|常駐程式>守护进程|平行計算>并行计算|幾內亞比索>几内亚比绍|序列>串行|序列埠>串口|序號產生器>注册机|庫欣氏症候群>库欣综合征|康乃狄克>康涅狄格|康乃狄克州>康涅狄格州|建構函式>构造函数|建構子>构造器|建立>创建|引數>参数|彩色超音波>彩超|影像>图像|影印>复印|影片>视频|彼得·傑克森>彼得·杰克逊|彼德·積遜>彼得·杰克逊|後勤支援>后勤支持|後天免疫缺乏症候群>获得性免疫缺陷综合征|後設資料>元数据|微控制器>单片机|德布西>德彪西|德弗札克>德沃夏克|德拉瓦>特拉华|德拉瓦州>特拉华州|德薩斯>得克萨斯|德薩斯州>得克萨斯州|心肌梗塞>心肌梗死|快取>缓存|快取記憶體>高速缓存|快捷半導體>仙童半导体|快閃記憶體>闪存|急性呼吸窘迫症候群>急性呼吸窘迫综合征|惡意程式>恶意程序|愛滋病>艾滋病|愛滋病患>艾滋病人|愛滋病毒>艾滋病毒|愛瑪·湯馬士>艾玛·托马斯|愛荷華>艾奥瓦|愛荷華州>艾奥瓦州|愛黛兒·羅曼斯基>阿黛尔·罗曼斯基|感測>传感|慢性疲勞症候群>慢性疲劳综合征|憂鬱症>抑郁症|應用程式>应用程序|戒斷症候群>戒断综合征|截圖>截屏|戴奧辛>二𫫇英|戴流士>戴留斯|批次>批量|技術支援>技术支持|技術長>首席技术官|拉摩>拉莫|拉羅>拉洛|拉赫曼尼諾夫>拉赫玛尼诺夫|指令式程式設計>命令式编程|指令碼>脚本|指標>指针|捲軸>滚动条|掃描器>扫描仪|排程>调度|控制代碼>句柄|控制元件>控件|提佩特>蒂佩特|搜尋>搜索|摺積>卷积|撥出>呼出|擴充套件>扩展|擴音>免提|擷取>截取|攜帶型>便携式|攝護腺>前列腺|支援>支持|支援多平臺>支持多平台|效能>性能|整合>集成|數位>数字|數位人文>数字人文|數位印刷>数字印刷|數位電子>数字电子|數位電路>数字电路|數據機>调制解调器|文件>文档|文書處理>文字处理|斯洛維尼亞>斯洛文尼亚|新增>添加|新罕布夏>新罕布什尔|新罕布夏州>新罕布什尔州|方程式|映象>镜像|映象管>显像管|時脈頻率>时钟频率|普羅高菲夫>普罗科菲耶夫|普賽爾>珀塞尔|晶片>芯片|智慧>智能|智慧財產權>知识产权|暫存器>寄存器|最佳化>优化|有失真壓縮>有损压缩|朗·侯活>朗·霍华德|朗·霍華>朗·霍华德|林姆斯基-高沙可夫>里姆斯基-科萨科夫|查德>乍得|查理士·路雲>查尔斯·罗文|查詢>查找|柯恩兄弟>科恩兄弟|柯普蘭>科普兰|柯雷利>科雷利|核取按鈕>复选按钮|核取方塊>复选框|核心>内核|格瑞那達>格林纳达|桌上型>桌面型|桌上型電腦>台式机|桌布>壁纸|梅湘>梅西安|梅爾·吉勃遜>梅尔·吉布森|梳芙厘>舒芙蕾|森·曼特斯>山姆·曼德斯|楊納傑克>雅纳切克|榴槤>榴莲|標頭檔案>头文件|模組>模块|模里西斯>毛里求斯|機會率>概率|機率>概率|檔名>文件名|檔案>文件|檢視>查看|欄位>字段|歐巴馬>奥巴马|正子>正电子|正子斷層造影>正电子发射计算机断层|正規化>范式|正規表示式>正则表达式|殭屍行程>僵尸进程|母音>元音|氣泡排序>冒泡排序|永珍>万象|永續性>持久性|汶萊>文莱|沙烏地阿拉伯>沙特阿拉伯|沙烏地阿美>沙特阿美|沙烏地阿美公司>沙特阿美公司|法蘭絲·麥杜雯>弗朗西丝·麦克多曼德|法蘭西絲·麥朵曼>弗朗西丝·麦克多曼德|泡麵>方便面|波克夏海瑟威>伯克希尔哈撒韦|波克夏海瑟威公司>伯克希尔哈撒韦公司|波凱里尼>博凯里尼|波士尼亞赫塞哥維納>波斯尼亚黑塞哥维那|波札那>博茨瓦纳|波長分波多工>波分复用|活地·亞倫>伍迪·艾伦|海飛茲>海菲茨|游標>光标|湯賀柏>汤姆·霍伯|溢位>溢出|滑鼠>鼠标|演算法>算法|漢他病毒>汉坦病毒|潘德列茲基>潘德列茨基|烏茲別克>乌兹别克斯坦|無失真壓縮>无损压缩|燒錄>刻录|營運長>首席运营官|父行程>父进程|片語>词组|物件>对象|物件導向>面向对象|狀態列>状态栏|獅子山>塞拉利昂|珍·康萍>简·坎皮恩|珍·甘比茵>简·坎皮恩|班·艾佛列克>本·阿弗莱克|瓜地馬拉>危地马拉|甘比亞>冈比亚|甘胺酸>甘氨酸|甲硫胺酸>甲硫氨酸|畢·彼特>布拉德·皮特|畫素>像素|異亮胺酸>异亮氨酸|異白胺酸>异亮氨酸|登入>登录|登出>注销|登錄檔>注册表|白胺酸>亮氨酸|白血球>白细胞|白遼士>柏辽兹|盧安達>卢旺达|目的碼>目标代码|直譯器>解释器|相容>兼容|相簿>相册|真實模式>实模式|睡眠呼吸中止症>睡眠呼吸暂停综合征|矽>硅|砈>砹|破圖>花屏|硬碟>硬盘|硬體>硬件|碟片>盘片|磁碟>磁盘|磁碟機代號>盘符|磁軌>磁道|社群>社区|福斯汽車>大众汽车|福斯汽車集團>大众汽车集团|福斯集團>大众集团|私隱權>隐私权|程序導向>面向过程|程序式程式設計>过程式编程|程式>程序|程式庫>程序库|程式碼>代码|程式設計>编程|程式設計師>程序员|程式語言>编程语言|稽核>审核|穀氨醯胺>谷氨酰胺|穀胺酸>谷氨酸|穆索斯基>穆索尔斯基|積體電路>集成电路|空氣清淨機>空气净化器|空間多工>空分复用|突尼西亞>突尼斯|筆記型電腦>笔记本电脑|簡報>演示文稿|簡訊>短信|簽帳金融卡>借记卡|米克·尼高斯>迈克·尼科尔斯|米歇爾·哈札納維西斯>米歇尔·阿扎纳维西于斯|米路·吉遜>梅尔·吉布森|米高·哈薩拿維斯>米歇尔·阿扎纳维西于斯|米高·德格拉斯>迈克尔·道格拉斯|精胺酸>精氨酸|約瑟·曼基威士>约瑟夫·曼凯维奇|約瑟夫·孟威茲>约瑟夫·曼凯维奇|紅血球>红细胞|紐澤西>新泽西|紐澤西州>新泽西州|紐西蘭>新西兰|索羅門群島>所罗门群岛|索馬利亞>索马里|終端使用者>最终用户|組合語言>汇编语言|組胺酸>组氨酸|組譯>汇编|組譯器>汇编器|結束通話>挂断|絲胺酸>丝氨酸|經前症候群>经前期综合征|維吉尼亞>弗吉尼亚|維吉尼亞州>弗吉尼亚州|維德角>佛得角|維珍尼亞>弗吉尼亚|維珍尼亞州>弗吉尼亚州|網咖>网吧|網絡卡>网卡|網路>网络|網路上的芳鄰>网上邻居|網路社群>网络社区|網際網路>互联网|線上>在线|線上社群>在线社区|編寫程式>编写程序|縮圖>缩略图|縮排>缩进|繫結>绑定|纈胺酸>缬氨酸|羅勃·辛密克斯>罗伯特·泽米吉斯|羅德島>罗得岛|羅德島州>罗得岛州|羅拔·淮斯>罗伯特·怀斯|羅拔·湛米基斯>罗伯特·泽米吉斯|羅拔·烈福>罗伯特·雷德福|美屬維京群島>美属维尔京群岛|義大利>意大利|老年失智症>老年痴呆症|聖克里斯多福及尼維斯>圣基茨和尼维斯|聖文森及格瑞那丁>圣文森特和格林纳丁斯|聖露西亞>圣卢西亚|聖馬利諾>圣马力诺|聯結器>连接器|聯絡>联系|肯亞>肯尼亚|背景處理程序>后台进程|胰臟>胰腺|胱胺酸>胱氨酸|胺基酸>氨基酸|脯胺酸>脯氨酸|腎病症候群>肾病综合征|腕隧道症候群>腕管综合征|腦梗塞>脑梗死|腳踏車>自行车|自動旋轉螢幕>自动转屏|自閉症>孤独症|興德密特>欣德米特|色胺酸>色氨酸|艾克森美孚>埃克森美孚|艾力謝路·高沙里斯·依拿力圖>亚历杭德罗·冈萨雷斯·伊纳里图|艾爾加>埃尔加|艾瑪·湯瑪斯>艾玛·托马斯|苯丙胺酸>苯丙氨酸|茅利塔尼亞>毛里塔尼亚|荀白克>勋伯格|莫三比克>莫桑比克|莫札特>莫扎特|華倫·比提>沃伦·比蒂|華格納>瓦格纳|華爾頓>沃尔顿|萊許>赖希|萊雅>欧莱雅|萊雅集團>欧莱雅集团|萬用字元>通配符|萬那杜>瓦努阿图|葉門>也门|葛令卡>格林卡|葛利格>格里格|葛拉斯>格拉斯|葛摩>科摩罗|蒲隆地>布隆迪|蓋亞那>圭亚那|蓋希文>格什温|蕭士塔高維契>肖斯塔科维奇|蕭邦>肖邦|薛尼·波拉克>西德尼·波拉克|薩拉沙泰>萨拉萨蒂|薩提>萨蒂|藍色畫面>蓝屏|蘇利南>苏里南|蘇胺酸>苏氨酸|虛擬函式>虚函数|虛擬機器>虚拟机|虛擬碼>伪代码|螢幕>屏幕|血紅素>血红蛋白|行內函數>内联函数|行動式>便携式|行動數據>移动数据|行動硬碟>移动硬盘|行動網路>移动网络|行動通訊>移动通信|行動電話>移动电话|行程管理>进程管理|行程間通訊>进程间通信|衣索比亞>埃塞俄比亚|表示式>表达式|裝置>设备|複製>拷贝|西元>公元|西恩·貝克>肖恩·贝克|西維吉尼亞>西弗吉尼亚|西維吉尼亞州>西弗吉尼亚州|西維珍尼亞>西弗吉尼亚|西維珍尼亞州>西弗吉尼亚州|西貝流士>西贝柳斯|視窗>窗口|視覺化>可视化|視訊>视频|視訊會議>视频会议|視訊記憶體>显存|視訊通話>视频通话|解析度>分辨率|解構函式>析构函数|解構子>析构函数|解除安裝>卸载|觸控>触摸|觸控式螢幕>触摸屏|計程車>出租车|訊息>消息|訊號>信号|訊雜比>信噪比|記憶體>内存|記憶體模組>内存条|設定>设置|許可權>权限|詹姆斯·卡麥隆>詹姆斯·卡梅隆|調變>调制|諾魯>瑙鲁|識別符號>标识符|變數>变量|象牙海岸>科特迪瓦|貝南>贝宁|貝里尼>贝利尼|貝里斯>伯利兹|貼上>粘贴|資料>数据|資料來源>数据源|資料倉儲>数据仓库|資料包>数据报|資料夾>文件夹|資料庫>数据库|資料探勘>数据挖掘|資訊>信息|資訊安全>信息安全|資訊理論>信息论|資訊科技>信息技术|資訊長>首席信息官|賓·艾佛力>本·阿弗莱克|賓士>奔驰|賓夕凡尼亞>宾夕法尼亚|賓夕凡尼亞州>宾夕法尼亚州|賴比瑞亞>利比里亚|賴索托>莱索托|超程式設計>元编程|超音波>超声波|路蘭>诺兰|跳脫字元>转义字符|軟碟機>软驱|軟體>软件|軟體動物>软体动物|載入>加载|載入程式>引导程序|輝達>英伟达|辛·貝克>肖恩·贝克|辛巴威>津巴布韦|迦納>加纳|迴圈>循环|通訊>通信|通話卡>通讯卡|通話記錄>联系历史|速食麵>方便面|連結>链接|連結串列>链表|連線>连接|進位制>进制|進階>高级|進階搜尋>高级搜索|進階設定>高级设置|進階選項>高级选项|運算元>操作数|運算子>操作符|運算式>表达式|過動症>多动症|過載>重载|遞迴>递归|遠端>远程|遮蔽>屏蔽|選單>菜单|邏輯閘>逻辑门|那杜>温纳图万|部落格>博客|都會網路>城域网|酪胺酸>酪氨酸|醯>酰|釋出>发布|重新命名>重命名|重新整理>刷新|重灌>重装|金氧半導體>金属氧化物半导体|金鑰>密钥|鈽>钚|鉲>锎|鋂>镅|錄影>录像|鎝>锝|鎦>镥|鑀>锿|開啟>打开|開源社群>开源社区|閘流體>晶闸管|閘道器>网关|閘電路>门电路|關聯式資料庫>关系数据库|防寫>写保护|防毒>杀毒|阻斷劑>阻滞剂|阿利安卓·崗札雷·伊納利圖>亚历杭德罗·冈萨雷斯·伊纳里图|阿拉伯聯合大公國>阿拉伯联合酋长国|阿斯匹靈>阿司匹林|阿斯特捷利康>阿斯利康|阿斯特捷利康公司>阿斯利康公司|阿茲海默氏症>阿尔茨海默氏症|阿茲海默症>阿尔茨海默症|陣列>数组|除錯>调试|隨身碟>U盘|雜湊>哈希|離線>脱机|離胺酸>赖氨酸|雲端儲存>云存储|雲端計算>云计算|雷射>激光|雷諾氏症候群>雷诺综合征|電晶體>晶体管|電腦保安>计算机安全|電腦斷層>计算机断层|電腦科學>计算机科学|電腦程式>计算机程序|霍洛維茲>霍洛维茨|非同步>异步|韋本>韦伯恩|韋瓦第>维瓦尔第|韌體>固件|韓德爾>亨德尔|音效卡>声卡|音訊>音频|頁尾>页脚|頁首>页眉|預設值>默认值|頻寬>带宽|類别範本>类模板|類比>模拟|類比電子>模拟电子|類比電路>模拟电路|顧爾德>古尔德|顯示卡>显卡|飛航模式>飞行模式|馬丁·史柯西斯>马丁·斯科塞斯|馬凡氏症>马方综合征|馬凡氏症候群>马方综合征|馬利共和國>马里共和国|馬利蘭>马里兰|馬利蘭州>马里兰州|馬爾地夫>马尔代夫|馬田·史高西斯>马丁·斯科塞斯|駭客>黑客|驅動程式>驱动程序|高安兄弟>科恩兄弟|高效能運算>高性能计算|高畫質>高清|高空彈跳>蹦极|高階>高级|高階語言>高级语言|麥克·尼可斯>迈克·尼科尔斯|麥克·道格拉斯>迈克尔·道格拉斯|麩胺酸>谷氨酸|麩醯胺酸>谷氨酰胺|麻薩諸塞>马萨诸塞|麻薩諸塞州>马萨诸塞州|黃體素>孕酮|點選>点击|點陣圖>位图",
    _REG_CT: "牠妳砲",
    _REG_CS: "它你炮",

    _config: {
      mode: 'mainland',     // 'mainland' (characters + phrases + TW/HK terms) | 'chars' (characters + phrase disambiguation only)
      smartDetect: true,    // Auto-detect Traditional pages/blocks; skip pure Simplified pages
      convertQuotes: true,  // Convert 「」/『』 to “”/‘’ (skips Japanese kana blocks)
      watchDynamic: true    // Observe DOM mutations (PageStream, SPAs, infinite scroll)
    },

    SKIP_TAGS: new Set([
      'SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TEXTAREA', 'INPUT', 'SELECT', 'OPTION',
      'CODE', 'PRE', 'KBD', 'SAMP', 'VAR', 'SVG', 'MATH', 'CANVAS', 'IFRAME', 'OBJECT',
      'EMBED', 'HEAD', 'META', 'LINK', 'BESING-HOST', 'BESING-LOG-VIEWER'
    ]),

    _CJK_OR_QUOTE_RE: /[\u3400-\u9FFF\uF900-\uFAFF\u300C-\u300F\uFE41-\uFE44]|[\uD840-\uD8BF][\uDC00-\uDFFF]/,
    _COMPAT_RE: /[\uF900-\uFAFF]/,
    _KANA_RE: /[\u3040-\u309F\u30A0-\u30FF]/,
    _QUOTE_RE: /[「」『』﹁﹂﹃﹄]/,

    // Runtime state (engine tables are lazily materialized only on first CJK conversion)
    _engineReady: false,
    _charMapBase: null,
    _charMapFull: null,
    _phraseIdxBase: null,
    _phraseIdxFull: null,
    _strictTrad: null,
    _strictSimp: null,

    _active: false,
    _paused: false,
    _isWriting: false,
    _pageIsTrad: false,
    _pageState: 'idle', // 'idle' | 'trad' | 'mixed' | 'simp' | 'non-cjk' | 'forced'
    _convertedNodes: 0,
    _convertedChars: 0,
    _scanGen: 0,
    _origTextMap: null,
    _origTitle: null,
    _lastTitleOut: null,

    _bodyObserver: null,
    _titleObserver: null,
    _pendingRoots: null,
    _flushTimer: null,
    _domReadyHandler: null,
    _loadHandler: null,

    _ensureEngine() {
      if (this._engineReady) return;

      const baseChars = new Map();
      const bmpT = this._BMP_T;
      const bmpS = this._BMP_S;
      for (let i = 0; i < bmpT.length; i++) {
        baseChars.set(bmpT[i], bmpS[i]);
      }

      const extT = Array.from(this._EXT_T);
      const extS = Array.from(this._EXT_S);
      for (let i = 0; i < extT.length; i++) {
        baseChars.set(extT[i], extS[i]);
      }

      const fullChars = new Map(baseChars);
      const regCT = this._REG_CT;
      const regCS = this._REG_CS;
      for (let i = 0; i < regCT.length; i++) {
        fullChars.set(regCT[i], regCS[i]);
      }

      const sharedT = new Set(Array.from(this._SHARED_T));
      const sharedS = new Set(Array.from(this._SHARED_S));
      const strictTrad = new Set();
      const strictSimp = new Set();

      for (let i = 0; i < bmpT.length; i++) {
        const t = bmpT[i];
        const s = bmpS[i];
        if (!sharedT.has(t)) strictTrad.add(t);
        if (!sharedS.has(s)) strictSimp.add(s);
      }
      for (let i = 0; i < regCT.length; i++) {
        strictTrad.add(regCT[i]);
      }

      const parsePhrases = (encoded, targetMap) => {
        if (!encoded) return;
        const parts = encoded.split('|');
        for (let i = 0; i < parts.length; i++) {
          const item = parts[i];
          if (!item) continue;
          const sep = item.indexOf('>');
          if (sep === -1) {
            targetMap.set(item, item);
          } else {
            targetMap.set(item.slice(0, sep), item.slice(sep + 1));
          }
        }
      };

      const buildIndex = (phraseMap) => {
        const idx = new Map();
        phraseMap.forEach((val, key) => {
          const first = key[0];
          let bucket = idx.get(first);
          if (!bucket) {
            bucket = [];
            idx.set(first, bucket);
          }
          bucket.push([key, val]);
        });
        idx.forEach((bucket) => {
          if (bucket.length > 1) {
            bucket.sort((a, b) => b[0].length - a[0].length);
          }
        });
        return idx;
      };

      const basePhraseMap = new Map();
      parsePhrases(this._BASE_P, basePhraseMap);

      const fullPhraseMap = new Map(basePhraseMap);
      parsePhrases(this._REG_P, fullPhraseMap);

      this._charMapBase = baseChars;
      this._charMapFull = fullChars;
      this._phraseIdxBase = buildIndex(basePhraseMap);
      this._phraseIdxFull = buildIndex(fullPhraseMap);
      this._strictTrad = strictTrad;
      this._strictSimp = strictSimp;
      this._engineReady = true;
    },

    _countScriptChars(text, maxInspect = 1200) {
      if (!text || !this._CJK_OR_QUOTE_RE.test(text)) return { trad: 0, simp: 0 };
      this._ensureEngine();
      let trad = 0;
      let simp = 0;
      const limit = Math.min(text.length, maxInspect);
      for (let i = 0; i < limit; i++) {
        const ch = text[i];
        if (this._strictTrad.has(ch)) trad++;
        else if (this._strictSimp.has(ch)) simp++;
      }
      return { trad, simp };
    },

    _convertQuotesText(text) {
      if (!this._QUOTE_RE.test(text) || this._KANA_RE.test(text)) return text;
      return text
        .replace(/[「﹁]/g, '“')
        .replace(/[」﹂]/g, '”')
        .replace(/[『﹃]/g, '‘')
        .replace(/[』﹄]/g, '’');
    },

    convertText(text, opts) {
      if (!text || typeof text !== 'string') return text;
      if (!this._CJK_OR_QUOTE_RE.test(text)) return text;
      this._ensureEngine();

      const cfg = opts ? { ...this._config, ...opts } : this._config;
      const useRegional = cfg.mode !== 'chars';
      const charMap = useRegional ? this._charMapFull : this._charMapBase;
      const phraseIdx = useRegional ? this._phraseIdxFull : this._phraseIdxBase;

      let src = this._COMPAT_RE.test(text) ? text.normalize('NFC') : text;
      const len = src.length;
      let out = '';
      let lastCopied = 0;
      let i = 0;

      while (i < len) {
        const code = src.charCodeAt(i);
        // Handle non-BMP surrogate pairs
        if (code >= 0xD800 && code <= 0xDBFF && i + 1 < len) {
          const next = src.charCodeAt(i + 1);
          if (next >= 0xDC00 && next <= 0xDFFF) {
            const pair = src.slice(i, i + 2);
            const mappedPair = charMap.get(pair);
            if (mappedPair !== undefined && mappedPair !== pair) {
              if (i > lastCopied) out += src.slice(lastCopied, i);
              out += mappedPair;
              lastCopied = i + 2;
            }
            i += 2;
            continue;
          }
        }

        const ch = src[i];
        const bucket = phraseIdx.get(ch);
        let matched = false;
        if (bucket) {
          for (let b = 0; b < bucket.length; b++) {
            const pat = bucket[b][0];
            if (src.startsWith(pat, i)) {
              const rep = bucket[b][1];
              if (rep !== pat) {
                if (i > lastCopied) out += src.slice(lastCopied, i);
                out += rep;
                lastCopied = i + pat.length;
              }
              i += pat.length;
              matched = true;
              break;
            }
          }
        }
        if (matched) continue;

        const mapped = charMap.get(ch);
        if (mapped !== undefined && mapped !== ch) {
          if (i > lastCopied) out += src.slice(lastCopied, i);
          out += mapped;
          lastCopied = i + 1;
        }
        i++;
      }

      if (lastCopied === 0) {
        out = src;
      } else if (lastCopied < len) {
        out += src.slice(lastCopied);
      }

      if (cfg.convertQuotes) {
        out = this._convertQuotesText(out);
      }
      return out;
    },

    _isBesingNode(el) {
      if (!el || el.nodeType !== 1) return false;
      const tag = el.tagName;
      if (tag === 'BESING-HOST' || tag === 'BESING-LOG-VIEWER') return true;
      const id = el.id || '';
      if (id === '__besing_root__' || id === 'besing-zapper-hud' || id === 'pagestream-status-toast') return true;
      if (el.closest && el.closest('besing-host, besing-log-viewer, #__besing_root__, #besing-zapper-hud')) return true;
      return false;
    },

    _shouldSkipElement(el) {
      if (!el || el.nodeType !== 1) return true;
      if (this.SKIP_TAGS.has(el.tagName)) return true;
      if (el.isContentEditable) return true;
      if (this._isBesingNode(el)) return true;
      return false;
    },

    _shouldSkipTextNode(textNode) {
      if (!textNode || textNode.nodeType !== 3) return true;
      let p = textNode.parentElement;
      if (!p) return true;
      while (p && p !== document.documentElement) {
        if (this.SKIP_TAGS.has(p.tagName) || p.isContentEditable || this._isBesingNode(p)) {
          return true;
        }
        p = p.parentElement;
      }
      return false;
    },

    _detectPageScript(root) {
      if (!this._config.smartDetect) {
        this._pageIsTrad = true;
        this._pageState = 'forced';
        return true;
      }

      const lang = String((document.documentElement && document.documentElement.lang) || '').trim().toLowerCase();
      if (/^zh[-_](hant|tw|hk|mo)\b/.test(lang)) {
        this._pageIsTrad = true;
        this._pageState = 'trad';
        return true;
      }
      const isDeclaredSimp = /^zh[-_](hans|cn|sg)\b/.test(lang);

      let trad = 0;
      let simp = 0;
      const titleCounts = this._countScriptChars(this._origTitle !== null ? this._origTitle : (document.title || ''), 400);
      trad += titleCounts.trad;
      simp += titleCounts.simp;

      const scanRoot = root || document.body;
      if (scanRoot) {
        const walker = document.createTreeWalker(scanRoot, NodeFilter.SHOW_TEXT, {
          acceptNode: (node) => {
            if (!node.nodeValue || node.nodeValue.trim().length === 0) return NodeFilter.FILTER_REJECT;
            if (this._shouldSkipTextNode(node)) return NodeFilter.FILTER_REJECT;
            return NodeFilter.FILTER_ACCEPT;
          }
        });
        let sampledChars = 0;
        let n = walker.nextNode();
        while (n && sampledChars < 6000) {
          const rec = this._origTextMap && this._origTextMap.get(n);
          const text = (rec && n.nodeValue === rec.lastOut) ? rec.orig : n.nodeValue;
          if (this._CJK_OR_QUOTE_RE.test(text)) {
            const c = this._countScriptChars(text, 800);
            trad += c.trad;
            simp += c.simp;
            sampledChars += Math.min(text.length, 800);
          }
          n = walker.nextNode();
        }
      }

      if (trad === 0 && simp === 0) {
        this._pageIsTrad = false;
        this._pageState = 'non-cjk';
        return false;
      }

      const pageThreshold = isDeclaredSimp ? 0.65 : 0.50;
      if (trad >= 1 && (simp === 0 || (trad / (trad + simp)) >= pageThreshold)) {
        this._pageIsTrad = true;
        this._pageState = 'trad';
        return true;
      }

      this._pageIsTrad = false;
      this._pageState = trad > 0 ? 'mixed' : 'simp';
      return false;
    },

    _shouldConvertText(text) {
      if (!text || !this._CJK_OR_QUOTE_RE.test(text)) return false;
      if (!this._config.smartDetect || this._pageIsTrad) return true;
      const c = this._countScriptChars(text, 1200);
      return c.trad >= 1 && (c.simp === 0 || c.trad >= c.simp);
    },

    _countDiffChars(a, b) {
      const len = Math.min(a.length, b.length);
      let diff = Math.abs(a.length - b.length);
      for (let i = 0; i < len; i++) {
        if (a[i] !== b[i]) diff++;
      }
      return diff;
    },

    _processTextNode(node) {
      if (!node || node.nodeType !== 3) return false;
      const current = node.nodeValue;
      if (!current || !this._CJK_OR_QUOTE_RE.test(current)) return false;

      if (!this._origTextMap) this._origTextMap = new WeakMap();
      const existing = this._origTextMap.get(node);
      // Determine authoritative source text (if page mutated the node, adopt the new source)
      const source = (existing && current === existing.lastOut) ? existing.orig : current;

      if (!this._shouldConvertText(source)) {
        // If previously converted under different settings, restore original
        if (existing && current === existing.lastOut && current !== existing.orig) {
          this._isWriting = true;
          try {
            node.nodeValue = existing.orig;
          } finally {
            this._isWriting = false;
          }
          if (existing.gen === this._scanGen) {
            this._convertedNodes = Math.max(0, this._convertedNodes - 1);
            this._convertedChars = Math.max(0, this._convertedChars - (existing.charDiff || 0));
          }
          this._origTextMap.delete(node);
        }
        return false;
      }

      const converted = this.convertText(source);
      if (converted === source) {
        if (existing && current === existing.lastOut && current !== source) {
          this._isWriting = true;
          try {
            node.nodeValue = source;
          } finally {
            this._isWriting = false;
          }
          if (existing.gen === this._scanGen) {
            this._convertedNodes = Math.max(0, this._convertedNodes - 1);
            this._convertedChars = Math.max(0, this._convertedChars - (existing.charDiff || 0));
          }
          this._origTextMap.delete(node);
        }
        return false;
      }

      if (current !== converted) {
        this._isWriting = true;
        try {
          node.nodeValue = converted;
        } finally {
          this._isWriting = false;
        }
      }

      const countedThisGen = Boolean(existing && existing.gen === this._scanGen);
      const charDiff = this._countDiffChars(source, converted);
      this._origTextMap.set(node, { orig: source, lastOut: converted, charDiff, gen: this._scanGen });
      if (!countedThisGen) {
        this._convertedNodes++;
        this._convertedChars += charDiff;
      } else if (existing.charDiff !== charDiff) {
        this._convertedChars += (charDiff - (existing.charDiff || 0));
      }
      return true;
    },

    _convertTitle() {
      const curTitle = document.title;
      if (!curTitle) return;
      const source = (this._origTitle !== null && curTitle === this._lastTitleOut) ? this._origTitle : curTitle;
      if (!this._shouldConvertText(source)) {
        if (this._origTitle !== null && curTitle === this._lastTitleOut && curTitle !== this._origTitle) {
          this._isWriting = true;
          try { document.title = this._origTitle; } finally { this._isWriting = false; }
          this._origTitle = null;
          this._lastTitleOut = null;
        }
        return;
      }
      const converted = this.convertText(source);
      if (converted !== source) {
        this._origTitle = source;
        this._lastTitleOut = converted;
        if (curTitle !== converted) {
          this._isWriting = true;
          try { document.title = converted; } finally { this._isWriting = false; }
        }
      }
    },

    _restoreTitle() {
      if (this._origTitle !== null && document.title === this._lastTitleOut) {
        this._isWriting = true;
        try { document.title = this._origTitle; } finally { this._isWriting = false; }
      }
      this._origTitle = null;
      this._lastTitleOut = null;
    },

    _convertRoot(root) {
      if (!root) return 0;
      if (root.nodeType === 3) {
        if (this._shouldSkipTextNode(root)) return 0;
        return this._processTextNode(root) ? 1 : 0;
      }
      if (root.nodeType !== 1 && root.nodeType !== 11) return 0;
      if (root.nodeType === 1 && this._shouldSkipElement(root)) return 0;

      let changed = 0;
      const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT, {
        acceptNode: (node) => {
          if (!node.nodeValue || !this._CJK_OR_QUOTE_RE.test(node.nodeValue)) return NodeFilter.FILTER_REJECT;
          if (this._shouldSkipTextNode(node)) return NodeFilter.FILTER_REJECT;
          return NodeFilter.FILTER_ACCEPT;
        }
      });

      const nodes = [];
      let n = walker.nextNode();
      while (n) {
        nodes.push(n);
        n = walker.nextNode();
      }

      for (let i = 0; i < nodes.length; i++) {
        if (this._processTextNode(nodes[i])) changed++;
      }
      return changed;
    },

    _restoreAll() {
      this._restoreTitle();
      if (document.body && this._origTextMap) {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        let n = walker.nextNode();
        this._isWriting = true;
        try {
          while (n) {
            const rec = this._origTextMap.get(n);
            if (rec && n.nodeValue === rec.lastOut) {
              n.nodeValue = rec.orig;
            }
            if (rec) this._origTextMap.delete(n);
            n = walker.nextNode();
          }
        } finally {
          this._isWriting = false;
        }
      }
      this._convertedNodes = 0;
      this._convertedChars = 0;
    },

    _emitActivity(count) {
      if (!count || count <= 0) return;
      try {
        window.dispatchEvent(new CustomEvent('besing:tool-activity', {
          detail: { id: this.id, count, flash: false }
        }));
      } catch (e) {}
    },

    _flushPending() {
      this._flushTimer = null;
      if (!this._active || this._paused || !this._pendingRoots || this._pendingRoots.size === 0) return;

      const roots = Array.from(this._pendingRoots);
      this._pendingRoots.clear();

      // If page was previously non-Traditional (e.g. SPA empty shell before hydration),
      // re-evaluate when substantial new content arrives.
      if (this._config.smartDetect && !this._pageIsTrad) {
        for (let i = 0; i < roots.length; i++) {
          const r = roots[i];
          if (r && r.isConnected && r.nodeType === 1) {
            const txt = r.textContent || '';
            if (txt.length >= 20 && this._CJK_OR_QUOTE_RE.test(txt)) {
              const c = this._countScriptChars(txt, 1500);
              if (c.trad >= 3 && (c.simp === 0 || (c.trad / (c.trad + c.simp)) >= 0.50)) {
                this._detectPageScript(document.body);
                if (this._pageIsTrad) {
                  this._convertTitle();
                  const total = this._convertRoot(document.body);
                  this._emitActivity(total);
                  return;
                }
              }
            }
          }
        }
      }

      let changed = 0;
      for (let i = 0; i < roots.length; i++) {
        const r = roots[i];
        if (!r || !r.isConnected) continue;
        changed += this._convertRoot(r);
      }
      this._emitActivity(changed);
    },

    _schedulePending(node) {
      if (!node || !this._active || this._paused) return;
      if (!this._pendingRoots) this._pendingRoots = new Set();
      this._pendingRoots.add(node);
      if (!this._flushTimer) {
        this._flushTimer = setTimeout(() => this._flushPending(), 120);
      }
    },

    _startObservers() {
      this._stopObservers();
      if (!this._config.watchDynamic) return;

      if (document.body) {
        this._bodyObserver = new MutationObserver((mutations) => {
          if (this._isWriting || !this._active || this._paused) return;
          for (let i = 0; i < mutations.length; i++) {
            const m = mutations[i];
            if (m.type === 'characterData') {
              const t = m.target;
              if (t && t.nodeType === 3) {
                const rec = this._origTextMap && this._origTextMap.get(t);
                if (rec && t.nodeValue === rec.lastOut) continue;
                if (t.nodeValue && this._CJK_OR_QUOTE_RE.test(t.nodeValue) && !this._shouldSkipTextNode(t)) {
                  this._schedulePending(t);
                }
              }
            } else if (m.type === 'childList' && m.addedNodes && m.addedNodes.length) {
              for (let j = 0; j < m.addedNodes.length; j++) {
                const added = m.addedNodes[j];
                if (!added) continue;
                if (added.nodeType === 1) {
                  if (!this._shouldSkipElement(added)) this._schedulePending(added);
                } else if (added.nodeType === 3) {
                  if (added.nodeValue && this._CJK_OR_QUOTE_RE.test(added.nodeValue) && !this._shouldSkipTextNode(added)) {
                    this._schedulePending(added);
                  }
                }
              }
            }
          }
        });
        this._bodyObserver.observe(document.body, {
          childList: true,
          subtree: true,
          characterData: true
        });
      }

      const titleEl = document.querySelector('title');
      if (titleEl) {
        this._titleObserver = new MutationObserver(() => {
          if (this._isWriting || !this._active || this._paused) return;
          this._convertTitle();
        });
        this._titleObserver.observe(titleEl, { childList: true, characterData: true, subtree: true });
      }
    },

    _stopObservers() {
      if (this._bodyObserver) {
        this._bodyObserver.disconnect();
        this._bodyObserver = null;
      }
      if (this._titleObserver) {
        this._titleObserver.disconnect();
        this._titleObserver = null;
      }
      if (this._flushTimer) {
        clearTimeout(this._flushTimer);
        this._flushTimer = null;
      }
      if (this._pendingRoots) {
        this._pendingRoots.clear();
      }
    },

    _runInitialScan() {
      if (!this._active || this._paused) return;
      this._scanGen++;
      this._convertedNodes = 0;
      this._convertedChars = 0;
      this._detectPageScript(document.body);
      this._convertTitle();
      const changed = document.body ? this._convertRoot(document.body) : 0;
      this._startObservers();
      this._emitActivity(changed);
    },

    rescan() {
      if (!this._active) return;
      this._paused = false;
      this._scanGen++;
      this._convertedNodes = 0;
      this._convertedChars = 0;
      this._detectPageScript(document.body);
      this._convertTitle();
      const changed = document.body ? this._convertRoot(document.body) : 0;
      this._startObservers();
      this._emitActivity(changed);
    },

    setPaused(paused) {
      const next = Boolean(paused);
      if (next === this._paused) return;
      this._paused = next;
      if (next) {
        this._stopObservers();
        this._restoreAll();
      } else if (this._active) {
        this.rescan();
      }
    },

    getStats() {
      return {
        active: this._active,
        paused: this._paused,
        pageState: this._pageState,
        pageIsTrad: this._pageIsTrad,
        convertedNodes: this._convertedNodes,
        convertedChars: this._convertedChars,
        mode: this._config.mode
      };
    },

    getSummaryStat() {
      if (!this._active) return '';
      if (this._paused) return 'original';
      if (this._convertedNodes > 0) return `${this._convertedNodes} converted`;
      if (this._pageState === 'simp') return 'skipped (simp)';
      if (this._pageState === 'non-cjk') return 'no CJK';
      return '0 converted';
    },

    debugStatus() {
      return `t2s=${this._config.mode}(n=${this._convertedNodes},c=${this._convertedChars},p=${this._pageState}${this._paused ? ',paused' : ''})`;
    },

    init(cfg) {
      this.destroy();
      if (cfg && typeof cfg === 'object') {
        this._config = { ...this._config, ...cfg };
      }
      this._active = true;
      this._paused = false;
      this._origTextMap = new WeakMap();
      this._pendingRoots = new Set();

      if (document.readyState === 'loading') {
        this._domReadyHandler = () => {
          this._domReadyHandler = null;
          this._runInitialScan();
        };
        document.addEventListener('DOMContentLoaded', this._domReadyHandler, { once: true });
      } else {
        this._runInitialScan();
      }

      if (document.readyState !== 'complete') {
        this._loadHandler = () => {
          this._loadHandler = null;
          if (this._active && !this._paused && this._convertedNodes === 0) {
            this._runInitialScan();
          }
        };
        window.addEventListener('load', this._loadHandler, { once: true });
      }
    },

    onConfigChange(cfg) {
      if (cfg && typeof cfg === 'object') {
        this._config = { ...this._config, ...cfg };
      }
      if (!this._active) return;
      if (this._paused) return;
      this.rescan();
    },

    destroy() {
      this._active = false;
      this._paused = false;
      if (this._domReadyHandler) {
        document.removeEventListener('DOMContentLoaded', this._domReadyHandler);
        this._domReadyHandler = null;
      }
      if (this._loadHandler) {
        window.removeEventListener('load', this._loadHandler);
        this._loadHandler = null;
      }
      this._stopObservers();
      this._restoreAll();
      this._pageIsTrad = false;
      this._pageState = 'idle';
    }
  };

  if (typeof window !== 'undefined') {
    window.__BESING_SCRIPTS__ = window.__BESING_SCRIPTS__ || {};
    window.__BESING_SCRIPTS__['trad-to-simp'] = TradToSimp;
    if (!window.__BESING_EMBEDDED__) {
      TradToSimp.init();
    }
  }
})();
