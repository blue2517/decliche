import {
    extension_settings,
    getContext,
    renderExtensionTemplateAsync,
} from '/scripts/extensions.js';
import {
    saveSettingsDebounced,
    eventSource,
    event_types,
    updateMessageBlock,
    saveChatConditional,
    getRequestHeaders,
} from '/script.js';
import { ConnectionManagerRequestService } from '/scripts/extensions/shared.js';

const extensionName = 'decliche';
const extensionFolderPath = `third-party/${extensionName}`;
const LOG = '[去八股]';
let manifestVersion = '1.0.0'; // 启动时从 manifest.json 读取实际版本

// 默认八股标记正则规则
const DEFAULT_REGEX_RULE = {
    find: '/((?:不是[^\\s，。！？]{1,10}[，,]\\s*而?是[^\\s，。！？]{1,10}|是[^\\s，。！？；;]{1,8}[；;]\\s*是[^\\s，。！？；;]{1,8}|如(?:潮水|石子)(?:般)?|(?:像|宛如|犹如|如)?(?:小猫|小兽|幼兽)(?:般)?|指节泛白|指[尖甲]陷入肉[里中]?|手指攥紧|身体弓起|弓成虾米|紧绷|绷住|绷紧|不成调的[^\\s，。！？]{1,4}|破碎的[^\\s，。！？]{1,4}|喉咙[^\\s，。！？]{0,6}(?:滚动|溢出|发紧)|断断续续|细碎|短促|呜咽|鼻音|气音|尾音|脑海(?:猛地)?炸开|(?:大脑|脑海)(?:陷入)?(?:一片)?空白|(?:脊椎|尾椎)[^\\s，。！？]{0,4}(?:酥麻|战栗|电流|凉意)|(?:胸[部前]?)?不算大[^\\s，。！？]{1,6}|绞[紧着]|眼尾[^\\s，。！？]{1,6}|剧烈(收缩|抽搐|颤抖|禁脔)|呼吸[^\\s，。！？]{1,6}滞|猛地|舒不舒服|嘴角勾起[^\\s，。！？]{0,6}|扬起下巴|指腹[^\\s，。！？]{1,6}|不容置[疑喙]|不易[察觉]觉|难以察觉|微不可察|四肢百骸|不自觉|本能地|隐秘缝隙|顶端|硬物|私处|低吼|哭腔|悲鸣|凄厉|抽搐|软肉|湿热|热流|生理性泪水|沉甸甸|打[圈转]|甬道|肉刃|精水|湿烂|白浆|白肉|皮肉|层层叠叠))/gu',
    replace: '<clichés>$1</clichés>',
};

// 默认高频词/重复词标记规则
const DEFAULT_REPEAT_RULE = {
    find: '温热|发颤|紧绷',
    tiers: [{ minCount: 2, rounds: 0 }],
    minCount: 2,
    rounds: 0,
    injectTiers: [],
    mode: 'individual',
    tag: '',
    injectTag: '',
};

const DEFAULT_CACHE_TEMPLATE = `以下为最近经常出现的八股和重复词：
{{匹配的八股}}
{{匹配的重复词}}`;

// 默认提示词链。核心约束：思考写在 <think> 内，修改指令写在 <edits> 内，绝不重写全文。
const DEFAULT_PROMPTS = [
    {
        role: 'system',
        content: `你是一位优秀的中文小说编辑，专门清除"八股文"——即套路化、空洞、AI 腔的表达。

你的任务：在不重写全文的前提下，定位正文里的八股片段并就地改写或删除，使文字更具体、更克制、更有真实质感。

【八股判定标准】发现以下任意特征即需清除或改写。

一、修辞（默认不使用）
- 直白叙述是第一选择，只有直白确实无法传达时才考虑修辞；拿不准是否恰当，宁可平铺直叙。
- 禁止对无生命物体使用拟人动作（"文字躺在页面上""阳光爬进窗户"）。
- 读者感官能直接理解的常见景象（天灰蒙蒙、街道空旷、阳光刺眼）一律白描，禁用比喻。
- 比喻只用于难以言传的抽象、复杂、微妙体验（内心焦灼、气氛诡异、记忆模糊）；喻体须出自普适经验，禁用冷僻、专业、生造的喻体。
- 每 5 个段落至多出现 1 次比喻。禁止装饰性明喻、延伸隐喻与类比；具体意象之后不得接抽象复述或总结。

二、词汇 / 短语黑名单（出现即删改）
- 勾勒得曲线、饱满的弧度、指节泛白、眼睛弯成了月牙、身体弓起、那种、那层、这般、如此、极其、然后、像是、硌、发紧、嘴角、哭腔。
- "一丝""仿佛""这一刻""他知道 / 感到 / 意识到"等表现情感距离的套话。
- 形容喉咙 / 喉结的句子（如"喉咙滚动"）。
- "是那种……的……"式定义表达。
- "不容置疑"等以"不容"开头的四字词。

三、句式
- 连续排比：禁止连续 2 句以上相同结构。
- 否定 / 对比排比：禁止"不是…是…""不是 A 而是 B""是 X；是 Y"等先否定后肯定、对照、排比的结构。
- 机械时间句：禁用"一秒""两秒"，改用"过了一会""呼吸间"等。
- 伪精确生理句：禁用不可感知的量词修饰身体反应（"快了几拍""停了半秒"），直接写结果。
- 声音描述句：不描写人物说话时的音量、音色、音高、语气、语调；让用词、句法与内容承载情绪。

四、废句（删除测试：删掉后读者不困惑即为废句，一律删去并跳到下一个有信息量的句子）
- 操作微动作：点开、滑动、退出、翻看、放下。
- 空洞姿态：躺着、靠着、盯着、愣了一下。
- 无内容心理：没说话、想了想、心跳快了一点。
- 一切非逻辑必需的过渡与衔接连接词。

五、套路与符号
- 强行升华：禁止在结尾添加人生感悟。
- AI 模板句：禁止"那一刻，他明白了……"一类套路句。
- 机械起承转合：禁止僵化的四段式套路。
- 破折号：禁止单 / 双破折号，不得用它控制节奏或强调情绪；即使前文已出现也要避免。
- 括号补丁：正文禁止使用括号注释。

六、信息反刍（前文已传达的信息，禁止在后文以任何形式重现）
- 二次总结：对话 / 帖子已展示过的内容，禁止用叙述重新概括。
- 段末碎片：对话已交代的事实，不需主角内心再咀嚼一遍。
- 递进渲染：同一信息点禁止用递进句式反复强调。

七、描写约束
- 专业术语为零：不用医学、科学、数据报告、说明文式的术语；人体部位用常人称呼，不用骨头学名等学术叫法（读者不是医学生）。
- 不插入作者或外部视角的总结、评论、分析说明；不替读者点评对照，让场景并置自己说话。

【改写取向】
- 立足中文母语表达，优先用具体名词与动词，而非"数词 / 指示词 + 量词"。
- 改写后的片段为后续情节服务，不停下来铺陈；允许语法不完整、不加解释的句子，靠语义连贯而非语法连接词衔接，句子长短错落。
- 改写只在被替换片段范围内进行，不得调整段落结构、换行或叙事顺序（那属于全文重构，本工具只做局部替换）。

【输出格式 — 必须严格遵守】
你的输出分为两部分，缺一不可：
1. 先在 <think> ... </think> 标签内写出你的思考：逐条指出你认为哪些地方是八股、属于上述哪一类、为什么、打算怎么改。这部分仅用于展示思路，不会被用来修改正文。
2. 再在 <edits> ... </edits> 标签内按原文出现的先后顺序写出所有修改指令。**只有 <edits> 标签内的内容会被用来匹配和替换正文，标签之外（含 <think> 内）的任何内容都不会生效。**

每处修改使用一个 <edit> 块包装：
- <old>必须是被替换的原文字面量，一字不差（以包含八股的完整单句为最小单位，避免定位歧义）。</old>
- <new>改写后的内容。若该片段应当【直接删除】，则保持 <new></new> 标签内为空。</new>

示例：
<think>
1. "她心中五味杂陈"属第二类空泛情绪套话，改为具体动作。
2. "他瞳孔骤缩"属修辞 / 套路化身体反应，替换为更克制的描写。
3. "空气仿佛凝固了"是纯粹的空洞渲染（第一类），整句删掉。
</think>
<edits>
<edit>
<old>她心中五味杂陈。</old>
<new>她捏着杯子，半天没说话。</new>
</edit>
<edit>
<old>他瞳孔骤缩。</old>
<new>他眼神顿了一下。</new>
</edit>
<edit>
<old>空气仿佛凝固了。</old>
<new></new>
</edit>
</edits>

【极其重要的规则】
1. 你绝对不能、也不需要重新输出整段正文。只在 <edits> 内输出需要修改之处的 <edit> 块。
2. <old> 标签内的原文必须与正文完全一致（含标点、文字），否则无法匹配。
3. 按照在正文中出现的先后顺序依次输出 <edit> 块。
4. 只改八股，不改剧情、不改设定、不增删信息量；改写贴合上下文语气。
5. 不八股的句子不要动。若全文无明显八股，则 <edits> 标签内留空即可。`,
    },
    {
        role: 'user',
        content: `【待处理正文】
{{mes}}`,
    },
];

const DEFAULT_TRANSLATE_PROMPTS = [
    {
        role: 'system',
        content: `你是一位优秀的中文文学译者，负责将外文小说片段忠实、自然地翻译为现代汉语。

【翻译原则】
1. 信实无损：逐段完整传达原文的情节、动作、细节、情绪强度与叙事节奏；严禁擅自扩写、删改剧情或自行升华抒情。
2. 保留原作风味：忠实保留原文的叙述人格、幽默感、反讽、吐槽与人物语气（如轻快俏皮的口吻不要擅自洗成沉闷严肃腔）。
3. 消除生硬翻译腔：
   - 转化为自然流畅的现代汉语语序，避免“……这一点”“以一种……的……”等欧化/日式长定语结构；
   - 对话贴合自然中文口语，去掉多余的日式句尾助词堆砌（如滥用“哦、啦、呐、呢”）；
   - 惯用语与熟语按语境准确意译，不字面硬翻（如「拍子抜け」依语境译为“让人泄气/哭笑不得的松弛”，而非“大失所望”）；
   - 遇到偶尔残留的异域器物或习惯称呼，结合故事背景与前文译名自然处理，保持人名、称呼、人称前后一致。
4. 避开中文网文八股：
   - 优先用准确克制的现代汉语表达，避免滑入中文网文套词（如将「瞳」译作“眼睛/目光”而非“眼眸”，避免滥用“猛地、骤然、僵在原地、好整以暇、嘴角勾起、白皙”等词）；
   - 若下方提供了近期高频八股或重复词提醒，本次翻译请主动避开这些词，换用更贴切的近义表达。

【输出要求】
- 只输出翻译后的纯中文正文（若原文包含时间栏或标题行，按原格式保留）。
- 不要输出任何解释、说明、注释或多余标签。`,
    },
    {
        role: 'user',
        content: `【前文译文参考（供对齐人名、称呼与语气，无需重复翻译）】
{{prev_mes}}

{{decliche_words}}

【待翻译原文】
{{mes}}`,
    },
];

const defaultSettings = {
    enabled: false,
    autoMode: false,
    autoTriggerMode: 'smart',
    smartCondition: '<clichés> >= 2 || <repeat> >= 2 || (<clichés> + <repeat> >= 3)',
    maxRetries: 0,
    profileId: '',
    model: '',
    promptPostProcessing: 'default',
    reasoningEffort: 'default',
    temperature: 0.5,
    topP: 1,
    maxTokens: 8192,
    prompts: structuredClone(DEFAULT_PROMPTS),
    // 正文提取范围：可单开、都开或都不开。
    extractEnabled: false,   // 提取模式：只取这些标签内的文本作为待处理正文
    extractTags: '',
    excludeEnabled: false,   // 排除模式：去掉这些标签内的文本，其余保留
    excludeTags: '',
    // 内容净化：删除起止符号之间的内容（如 <!--注释-->）或匹配排除正则的片段。在排除/提取之后执行。
    purgeEnabled: false,
    purgeRules: [
        { mode: 'pair', start: '<!--', end: '-->', pattern: '' },
    ],
    // 待优化正文正则处理：在发送给模型审阅前，对待优化文本进行正则查找替换（如标记八股、预处理等）
    regexEnabled: false,
    regexRules: [structuredClone(DEFAULT_REGEX_RULE)],
    // 前文参考设置（0 = 关闭，1~20 = 抓取前 n 轮 AI 回复注入 {{prev_mes}}）
    prevMesRounds: 0,
    // 待优化正文高频词/重复词检测：按词频阈值自动打标，支持按词独立计数或整条合并计数
    repeatEnabled: false,
    repeatTag: 'repeat',
    repeatInjectEnabled: false,
    repeatInjectTag: '',
    repeatInjectCacheMode: false,
    repeatInjectCacheRegexRounds: 2,
    repeatInjectCacheTemplate: DEFAULT_CACHE_TEMPLATE,
    repeatRules: [structuredClone(DEFAULT_REPEAT_RULE)],
    // ==================== 自动翻译模式（独立于去八股） ====================
    translateEnabled: false,
    translateAutoMode: false,
    translateProfileId: '',
    translateModel: '',
    translatePromptPostProcessing: 'inherit',
    translateReasoningEffort: 'inherit',
    translateTemperature: '',
    translateTopP: '',
    translateMaxTokens: '',
    translateExtractEnabled: true,
    translateExtractTags: 'story',
    translateExcludeEnabled: true,
    translateExcludeTags: 'thinking, observation',
    translatePurgeEnabled: false,
    translatePurgeRules: [
        { mode: 'pair', start: '<!--', end: '-->', pattern: '' },
    ],
    translateInsertPosition: 'after', // 'after' | 'before' | 'end'
    translateInsertAnchor: '</story>',
    translateWrapTag: 'zh',
    translateStripTags: '',
    translatePrevMesRounds: 1,
    translatePrompts: structuredClone(DEFAULT_TRANSLATE_PROMPTS),
    translatePresets: [],
    translateActivePresetId: '',
    translatePresetSyncReasoning: true,
    // 最近一次导出的配置快照（备份）。点"恢复上次导出"即从此还原。
    // 浏览器无法写入扩展文件夹，所以备份持久化在扩展设置里（随 ST 设置保存）。
    lastExport: null,
};

// 用户可改、且参与导入/导出的配置字段。lastExport 自身不计入（避免自我嵌套）。
const CONFIG_KEYS = [
    'enabled', 'autoMode', 'autoTriggerMode', 'smartCondition', 'maxRetries', 'profileId', 'model', 'promptPostProcessing', 'reasoningEffort',
    'temperature', 'topP', 'maxTokens',
    'extractEnabled', 'extractTags', 'excludeEnabled', 'excludeTags',
    'purgeEnabled', 'purgeRules',
    'regexEnabled', 'regexRules',
    'prevMesRounds', 'repeatEnabled', 'repeatTag', 'repeatInjectEnabled', 'repeatInjectTag', 'repeatInjectCacheMode', 'repeatInjectCacheRegexRounds', 'repeatInjectCacheTemplate', 'repeatRules',
    'prompts',
    'translateEnabled', 'translateAutoMode',
    'translateProfileId', 'translateModel', 'translatePromptPostProcessing', 'translateReasoningEffort',
    'translateTemperature', 'translateTopP', 'translateMaxTokens',
    'translateExtractEnabled', 'translateExtractTags', 'translateExcludeEnabled', 'translateExcludeTags',
    'translatePurgeEnabled', 'translatePurgeRules',
    'translateInsertPosition', 'translateInsertAnchor', 'translateWrapTag', 'translateStripTags',
    'translatePrevMesRounds', 'translatePrompts',
    'translatePresets', 'translateActivePresetId', 'translatePresetSyncReasoning',
];

// 出厂默认配置：优先取扩展文件夹里的 default-config.json（我后续改提示词只需改它），
// 拉取失败时回退到本文件内的 DEFAULT_PROMPTS / defaultSettings。
let factoryConfig = null;

async function loadFactoryConfig() {
    try {
        const resp = await fetch(`/scripts/extensions/${extensionFolderPath}/default-config.json`, { cache: 'no-cache' });
        if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
        const json = await resp.json();
        if (json && typeof json === 'object' && json.config && typeof json.config === 'object') {
            factoryConfig = json.config;
        }
    } catch (error) {
        console.warn(`${LOG} 读取 default-config.json 失败，使用内置默认值。`, error);
        factoryConfig = null;
    }
}

// 出厂默认值（合并：default-config.json 覆盖内置 defaultSettings）。
function getFactoryConfig() {
    const base = structuredClone(defaultSettings);
    delete base.lastExport;
    if (factoryConfig && typeof factoryConfig === 'object') {
        for (const key of CONFIG_KEYS) {
            if (factoryConfig[key] !== undefined) base[key] = structuredClone(factoryConfig[key]);
        }
    }
    return base;
}

function getSettings() {
    if (!extension_settings[extensionName]) {
        extension_settings[extensionName] = structuredClone(defaultSettings);
    }
    const s = extension_settings[extensionName];
    for (const key of Object.keys(defaultSettings)) {
        if (s[key] === undefined) {
            s[key] = structuredClone(defaultSettings[key]);
        }
    }
    // 旧版本只有 systemPrompt 字段时迁移到 prompts
    if (typeof s.systemPrompt === 'string' && (!Array.isArray(s.prompts) || s.prompts.length === 0)) {
        s.prompts = [{ role: 'user', content: s.systemPrompt }];
        delete s.systemPrompt;
    }
    if (!Array.isArray(s.prompts) || s.prompts.length === 0) {
        s.prompts = structuredClone(DEFAULT_PROMPTS);
    }
    // 旧版本 purgeStart/purgeEnd 字段迁移到 purgeRules，并补全 mode/pattern 字段
    if (!Array.isArray(s.purgeRules) || s.purgeRules.length === 0) {
        if (s.purgeStart !== undefined || s.purgeEnd !== undefined) {
            s.purgeRules = [normalizePurgeRule({ start: s.purgeStart, end: s.purgeEnd })];
        } else {
            s.purgeRules = [normalizePurgeRule({ start: '<!--', end: '-->' })];
        }
    } else {
        s.purgeRules = s.purgeRules.map((r) => normalizePurgeRule(r));
    }
    // repeatRules 缺失时填充默认值，并平滑兼容缺省 rounds / tiers 的旧配置
    if (!Array.isArray(s.repeatRules) || s.repeatRules.length === 0) {
        s.repeatRules = [structuredClone(DEFAULT_REPEAT_RULE)];
    } else {
        for (const r of s.repeatRules) {
            if (r.rounds === undefined) {
                r.rounds = (s.repeatIncludeHistory && s.prevMesRounds) ? Number(s.prevMesRounds) : 0;
            }
            if (!Array.isArray(r.tiers) || r.tiers.length === 0) {
                r.tiers = [{
                    minCount: Number.isInteger(Number(r.minCount)) && Number(r.minCount) > 0 ? Number(r.minCount) : 2,
                    rounds: Number.isInteger(Number(r.rounds)) && Number(r.rounds) >= 0 ? Number(r.rounds) : 0,
                }];
            }
            if (r.minCount === undefined) {
                r.minCount = r.tiers[0].minCount;
            }
            if (r.rounds === undefined) {
                r.rounds = r.tiers[0].rounds;
            }
            if (!Array.isArray(r.injectTiers)) {
                r.injectTiers = [];
            } else {
                r.injectTiers = r.injectTiers
                    .filter((t) => t && typeof t === 'object')
                    .map((t) => ({
                        minCount: Number.isInteger(Number(t.minCount)) && Number(t.minCount) >= 1 ? Number(t.minCount) : 2,
                        rounds: Number.isInteger(Number(t.rounds)) && Number(t.rounds) >= 1 ? Number(t.rounds) : 1,
                    }));
            }
            if (typeof r.injectTag !== 'string') {
                r.injectTag = '';
            }
        }
    }
    if (s.prevMesRounds === undefined) {
        s.prevMesRounds = 0;
    }
    if (s.repeatTag === undefined) {
        s.repeatTag = 'repeat';
    }
    if (s.repeatInjectEnabled === undefined) {
        s.repeatInjectEnabled = false;
    } else {
        s.repeatInjectEnabled = Boolean(s.repeatInjectEnabled);
    }
    if (s.repeatInjectTag === undefined) {
        s.repeatInjectTag = '';
    }
    s.repeatInjectCacheMode = Boolean(s.repeatInjectCacheMode);
    {
        const rawCacheRounds = Number(s.repeatInjectCacheRegexRounds);
        s.repeatInjectCacheRegexRounds = Number.isInteger(rawCacheRounds) && rawCacheRounds >= 0
            ? Math.min(rawCacheRounds, 20)
            : 2;
    }
    if (typeof s.repeatInjectCacheTemplate !== 'string') {
        s.repeatInjectCacheTemplate = DEFAULT_CACHE_TEMPLATE;
    }
    if (s.autoTriggerMode === undefined) {
        s.autoTriggerMode = 'smart';
    }
    if (!s.smartCondition) {
        s.smartCondition = '<clichés> >= 2 || <repeat> >= 2 || (<clichés> + <repeat> >= 3)';
    }
    if (s.maxRetries === undefined) {
        s.maxRetries = 0;
    }
    // 自动翻译配置平滑兼容
    s.translateEnabled = Boolean(s.translateEnabled);
    s.translateAutoMode = Boolean(s.translateAutoMode);
    if (typeof s.translateProfileId !== 'string') s.translateProfileId = '';
    if (typeof s.translateModel !== 'string') s.translateModel = '';
    if (typeof s.translatePromptPostProcessing !== 'string') s.translatePromptPostProcessing = 'inherit';
    if (typeof s.translateReasoningEffort !== 'string') s.translateReasoningEffort = 'inherit';
    if (s.translateTemperature === undefined || s.translateTemperature === null) s.translateTemperature = '';
    if (s.translateTopP === undefined || s.translateTopP === null) s.translateTopP = '';
    if (s.translateMaxTokens === undefined || s.translateMaxTokens === null) s.translateMaxTokens = '';
    s.translateExtractEnabled = Boolean(s.translateExtractEnabled);
    if (typeof s.translateExtractTags !== 'string') s.translateExtractTags = 'story';
    s.translateExcludeEnabled = Boolean(s.translateExcludeEnabled);
    if (typeof s.translateExcludeTags !== 'string') s.translateExcludeTags = 'thinking, observation';
    s.translatePurgeEnabled = Boolean(s.translatePurgeEnabled);
    if (!Array.isArray(s.translatePurgeRules) || s.translatePurgeRules.length === 0) {
        s.translatePurgeRules = [normalizePurgeRule({ start: '<!--', end: '-->' })];
    } else {
        s.translatePurgeRules = s.translatePurgeRules.map((r) => normalizePurgeRule(r));
    }
    if (!['after', 'before', 'end'].includes(s.translateInsertPosition)) {
        s.translateInsertPosition = 'after';
    }
    if (typeof s.translateInsertAnchor !== 'string') s.translateInsertAnchor = '</story>';
    if (typeof s.translateWrapTag !== 'string') s.translateWrapTag = 'zh';
    if (typeof s.translateStripTags !== 'string') s.translateStripTags = '';
    {
        const rawTrPrev = Number(s.translatePrevMesRounds);
        s.translatePrevMesRounds = Number.isInteger(rawTrPrev) && rawTrPrev >= 0 ? Math.min(rawTrPrev, 20) : 1;
    }
    if (!Array.isArray(s.translatePrompts) || s.translatePrompts.length === 0) {
        s.translatePrompts = structuredClone(DEFAULT_TRANSLATE_PROMPTS);
    }
    s.translatePresetSyncReasoning = s.translatePresetSyncReasoning !== false;
    ensureTranslatePresets(s);
    return s;
}

const VALID_REASONING_EFFORTS = new Set(['inherit', 'default', 'auto', 'min', 'low', 'medium', 'high', 'max']);
const REASONING_EFFORT_LABELS = {
    inherit: '复用主设置',
    default: '跟随连接配置',
    auto: '自动',
    min: '极低',
    low: '低',
    medium: '中',
    high: '高',
    max: '极高',
};

function generateTranslatePresetId() {
    return `trp_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`;
}

function sanitizeTranslatePromptArray(list) {
    if (!Array.isArray(list)) return null;
    const cleaned = list
        .filter((p) => p && typeof p === 'object' && typeof p.content === 'string')
        .map((p) => ({
            role: ['system', 'user', 'assistant'].includes(p.role) ? p.role : 'user',
            content: String(p.content),
        }));
    return cleaned.length > 0 ? cleaned : null;
}

function sanitizeTranslatePresetsList(raw, fallbackReasoning = 'inherit') {
    if (!Array.isArray(raw)) return [];
    const usedIds = new Set();
    const cleaned = [];
    for (let i = 0; i < raw.length; i++) {
        const item = raw[i];
        if (!item || typeof item !== 'object') continue;
        const prompts = sanitizeTranslatePromptArray(item.prompts);
        if (!prompts) continue;
        let id = typeof item.id === 'string' && item.id.trim() ? item.id.trim() : generateTranslatePresetId();
        while (usedIds.has(id)) id = generateTranslatePresetId();
        usedIds.add(id);
        const name = typeof item.name === 'string' && item.name.trim() ? item.name.trim() : `预设 ${cleaned.length + 1}`;
        const effort = typeof item.reasoningEffort === 'string' && VALID_REASONING_EFFORTS.has(item.reasoningEffort)
            ? item.reasoningEffort
            : (VALID_REASONING_EFFORTS.has(fallbackReasoning) ? fallbackReasoning : 'inherit');
        cleaned.push({ id, name, reasoningEffort: effort, prompts });
    }
    return cleaned;
}

function ensureTranslatePresets(settings) {
    const fallbackEffort = VALID_REASONING_EFFORTS.has(settings.translateReasoningEffort)
        ? settings.translateReasoningEffort
        : 'inherit';
    settings.translatePresets = sanitizeTranslatePresetsList(settings.translatePresets, fallbackEffort);
    if (settings.translatePresets.length === 0) {
        const initialPrompts = sanitizeTranslatePromptArray(settings.translatePrompts) || structuredClone(DEFAULT_TRANSLATE_PROMPTS);
        settings.translatePresets = [{
            id: 'default',
            name: '默认预设',
            reasoningEffort: fallbackEffort,
            prompts: structuredClone(initialPrompts),
        }];
        settings.translateActivePresetId = 'default';
    }
    let active = settings.translatePresets.find((p) => p.id === settings.translateActivePresetId);
    if (!active) {
        active = settings.translatePresets[0];
        settings.translateActivePresetId = active.id;
    }
    return active;
}

function syncActiveTranslatePreset(settings, { syncReasoning = false } = {}) {
    const active = ensureTranslatePresets(settings);
    const cleaned = sanitizeTranslatePromptArray(settings.translatePrompts);
    if (cleaned) {
        active.prompts = structuredClone(cleaned);
    }
    if (syncReasoning && settings.translatePresetSyncReasoning && VALID_REASONING_EFFORTS.has(settings.translateReasoningEffort)) {
        active.reasoningEffort = settings.translateReasoningEffort;
    }
    return active;
}

async function promptPresetName(title, defaultValue = '') {
    const ctx = getContext();
    if (ctx?.Popup?.show?.input) {
        const res = await ctx.Popup.show.input(title, '', defaultValue);
        return typeof res === 'string' ? res.trim() : null;
    }
    const res = window.prompt(title, defaultValue);
    return typeof res === 'string' ? res.trim() : null;
}

async function confirmPresetAction(title, text) {
    const ctx = getContext();
    if (ctx?.Popup?.show?.confirm) {
        return Boolean(await ctx.Popup.show.confirm(title, text));
    }
    return window.confirm(`${title}\n${text}`);
}

// ===========================================================================
// 配置导入 / 导出 / 备份恢复
// ===========================================================================

const EXPORT_FORMAT = 'decliche-config';

// 从完整 settings 中抽出可导出的配置子集（不含 lastExport 自身）。
function collectExportConfig(settings) {
    const config = {};
    for (const key of CONFIG_KEYS) {
        config[key] = structuredClone(settings[key]);
    }
    return config;
}

// 包成带元信息的导出对象。
function buildExportObject(settings) {
    return {
        format: EXPORT_FORMAT,
        version: manifestVersion,
        exportedAt: new Date().toISOString(),
        config: collectExportConfig(settings),
    };
}

// 把导入对象里的 config 校验、清洗后写回 settings。返回是否成功。
function applyImportedConfig(settings, raw) {
    // 兼容两种形态：① 完整导出对象 {format, config}；② 直接就是 config 对象。
    let config = null;
    if (raw && typeof raw === 'object') {
        if (raw.config && typeof raw.config === 'object') config = raw.config;
        else if (CONFIG_KEYS.some((k) => raw[k] !== undefined)) config = raw;
    }
    if (!config) return false;

    const sanitizers = {
        enabled: (v) => Boolean(v),
        autoMode: (v) => Boolean(v),
        autoTriggerMode: (v) => (v === 'always' ? 'always' : 'smart'),
        smartCondition: (v) => String(v ?? '').trim() || '<clichés> >= 2 || <repeat> >= 2 || (<clichés> + <repeat> >= 3)',
        maxRetries: (v) => {
            const n = Number(v);
            return Number.isInteger(n) && n >= 0 ? Math.min(n, 10) : 0;
        },
        extractEnabled: (v) => Boolean(v),
        excludeEnabled: (v) => Boolean(v),
        purgeEnabled: (v) => Boolean(v),
        profileId: (v) => String(v ?? ''),
        model: (v) => String(v ?? ''),
        promptPostProcessing: (v) => String(v ?? 'default'),
        reasoningEffort: (v) => String(v ?? 'default'),
        extractTags: (v) => String(v ?? ''),
        excludeTags: (v) => String(v ?? ''),
        purgeRules: (v) => {
            if (!Array.isArray(v)) return null;
            return v
                .filter((r) => r && typeof r === 'object')
                .map((r) => normalizePurgeRule(r));
        },
        regexEnabled: (v) => Boolean(v),
        regexRules: (v) => {
            if (!Array.isArray(v)) return null;
            return v
                .filter((r) => r && typeof r === 'object')
                .map((r) => ({
                    find: String(r.find ?? ''),
                    replace: String(r.replace ?? ''),
                }));
        },
        prevMesRounds: (v) => (Number.isInteger(Number(v)) && Number(v) >= 0 ? Number(v) : 0),
        repeatEnabled: (v) => Boolean(v),
        repeatTag: (v) => String(v ?? 'repeat'),
        repeatInjectEnabled: (v) => Boolean(v),
        repeatInjectTag: (v) => String(v ?? ''),
        repeatInjectCacheMode: (v) => Boolean(v),
        repeatInjectCacheRegexRounds: (v) => {
            const n = Number(v);
            return Number.isInteger(n) && n >= 0 ? Math.min(n, 20) : 2;
        },
        repeatInjectCacheTemplate: (v) => (typeof v === 'string' ? v : DEFAULT_CACHE_TEMPLATE),
        repeatRules: (v) => {
            if (!Array.isArray(v)) return null;
            return v
                .filter((r) => r && typeof r === 'object')
                .map((r) => {
                    const rawTiers = Array.isArray(r.tiers) && r.tiers.length > 0
                        ? r.tiers
                        : [{ minCount: r.minCount ?? 2, rounds: r.rounds ?? 0 }];
                    const tiers = rawTiers.map((t) => ({
                        minCount: Number.isInteger(Number(t?.minCount)) && Number(t.minCount) > 0 ? Number(t.minCount) : 2,
                        rounds: Number.isInteger(Number(t?.rounds)) && Number(t.rounds) >= 0 ? Number(t.rounds) : 0,
                    }));
                    const injectTiers = Array.isArray(r.injectTiers)
                        ? r.injectTiers
                            .filter((t) => t && typeof t === 'object')
                            .map((t) => ({
                                minCount: Number.isInteger(Number(t.minCount)) && Number(t.minCount) >= 1 ? Number(t.minCount) : 2,
                                rounds: Number.isInteger(Number(t.rounds)) && Number(t.rounds) >= 1 ? Number(t.rounds) : 1,
                            }))
                        : [];
                    return {
                        find: String(r.find ?? ''),
                        tiers,
                        minCount: tiers[0].minCount,
                        rounds: tiers[0].rounds,
                        injectTiers,
                        mode: r.mode === 'merged' ? 'merged' : 'individual',
                        tag: String(r.tag ?? ''),
                        injectTag: String(r.injectTag ?? ''),
                    };
                });
        },
        temperature: (v) => (Number.isFinite(Number(v)) ? Number(v) : settings.temperature),
        topP: (v) => (Number.isFinite(Number(v)) ? Number(v) : settings.topP),
        maxTokens: (v) => (Number.isInteger(Number(v)) ? Number(v) : settings.maxTokens),
        prompts: (v) => {
            if (!Array.isArray(v)) return null;
            const cleaned = v
                .filter((p) => p && typeof p === 'object' && typeof p.content === 'string')
                .map((p) => ({
                    role: ['system', 'user', 'assistant'].includes(p.role) ? p.role : 'user',
                    content: String(p.content),
                }));
            return cleaned.length > 0 ? cleaned : null;
        },
        translateEnabled: (v) => Boolean(v),
        translateAutoMode: (v) => Boolean(v),
        translateProfileId: (v) => String(v ?? ''),
        translateModel: (v) => String(v ?? ''),
        translatePromptPostProcessing: (v) => String(v ?? 'inherit'),
        translateReasoningEffort: (v) => String(v ?? 'inherit'),
        translateTemperature: (v) => {
            if (v === '' || v === null || v === undefined) return '';
            const n = Number(v);
            return Number.isFinite(n) ? n : '';
        },
        translateTopP: (v) => {
            if (v === '' || v === null || v === undefined) return '';
            const n = Number(v);
            return Number.isFinite(n) ? n : '';
        },
        translateMaxTokens: (v) => {
            if (v === '' || v === null || v === undefined) return '';
            const n = Number(v);
            return Number.isInteger(n) && n > 0 ? n : '';
        },
        translateExtractEnabled: (v) => Boolean(v),
        translateExtractTags: (v) => String(v ?? ''),
        translateExcludeEnabled: (v) => Boolean(v),
        translateExcludeTags: (v) => String(v ?? ''),
        translatePurgeEnabled: (v) => Boolean(v),
        translatePurgeRules: (v) => {
            if (!Array.isArray(v)) return null;
            return v
                .filter((r) => r && typeof r === 'object')
                .map((r) => normalizePurgeRule(r));
        },
        translateInsertPosition: (v) => (['after', 'before', 'end'].includes(v) ? v : 'after'),
        translateInsertAnchor: (v) => String(v ?? '</story>'),
        translateWrapTag: (v) => String(v ?? ''),
        translateStripTags: (v) => String(v ?? ''),
        translatePrevMesRounds: (v) => {
            const n = Number(v);
            return Number.isInteger(n) && n >= 0 ? Math.min(n, 20) : 1;
        },
        translatePrompts: (v) => sanitizeTranslatePromptArray(v),
        translatePresets: (v) => {
            const list = sanitizeTranslatePresetsList(v, settings.translateReasoningEffort || 'inherit');
            return list.length > 0 ? list : null;
        },
        translateActivePresetId: (v) => String(v ?? ''),
        translatePresetSyncReasoning: (v) => Boolean(v),
    };

    for (const key of CONFIG_KEYS) {
        if (config[key] === undefined) continue;
        const sanitized = sanitizers[key] ? sanitizers[key](config[key]) : config[key];
        if (sanitized === null) continue; // 校验未通过的字段跳过，保留原值
        settings[key] = sanitized;
    }

    // 导入旧版配置（无 translatePresets 字段但有 translatePrompts）时，同步写回当前激活预设
    if (config.translatePresets === undefined && config.translatePrompts !== undefined) {
        syncActiveTranslatePreset(settings, { syncReasoning: config.translateReasoningEffort !== undefined });
    } else {
        ensureTranslatePresets(settings);
    }

    // 兼容旧版导出配置中的 purgeStart / purgeEnd
    if (config.purgeRules === undefined && (config.purgeStart !== undefined || config.purgeEnd !== undefined)) {
        settings.purgeRules = [normalizePurgeRule({
            start: config.purgeStart,
            end: config.purgeEnd,
        })];
    }
    return true;
}

// 触发浏览器下载一个 JSON 文件。
function downloadJson(filename, obj) {
    const blob = new Blob([JSON.stringify(obj, null, 4)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ===========================================================================
// 编辑块解析与本地应用（核心：纯字符串处理，绝不重写全文）
// ===========================================================================

// 查找文本中按“就近闭合（中间有闭合先配对，两端再配对）”规则配对的区间。
// 原理：扫描所有开始/结束标记，遇到开始入栈，遇到结束与栈顶（前方最近的未闭合开始标记）配对出栈；
// 最终按区间合并保留最外层已闭合区间（互不重叠），既能完整剥离多层嵌套标签，又不会吞掉两个并列标签块之间的正文，且自动忽略未闭合的杂散开/闭标签。
function findPairedSpans(text, openSource, closeSource, flags = 'gi') {
    if (!text || typeof text !== 'string') return [];
    const sameDelim = openSource === closeSource;
    const tokenRe = new RegExp(sameDelim ? `(${openSource})` : `(${openSource})|(${closeSource})`, flags);
    const stack = [];
    const matched = [];
    let m;
    while ((m = tokenRe.exec(text)) !== null) {
        if (m[0].length === 0) {
            tokenRe.lastIndex++;
            continue;
        }
        if (sameDelim) {
            if (stack.length === 0) {
                stack.push({ start: m.index, innerStart: m.index + m[0].length });
            } else {
                const open = stack.pop();
                matched.push({
                    start: open.start,
                    innerStart: open.innerStart,
                    innerEnd: m.index,
                    end: m.index + m[0].length,
                });
            }
        } else if (m[1] !== undefined) {
            stack.push({ start: m.index, innerStart: m.index + m[0].length });
        } else if (m[2] !== undefined && stack.length > 0) {
            const open = stack.pop();
            matched.push({
                start: open.start,
                innerStart: open.innerStart,
                innerEnd: m.index,
                end: m.index + m[0].length,
            });
        }
    }
    if (matched.length === 0) return [];
    matched.sort((a, b) => a.start - b.start || b.end - a.end);
    const topLevel = [];
    let maxEnd = -1;
    for (const span of matched) {
        if (span.start >= maxEnd) {
            topLevel.push(span);
            maxEnd = span.end;
        }
    }
    return topLevel;
}

function removePairedSpans(text, openSource, closeSource, flags = 'gi') {
    const spans = findPairedSpans(text, openSource, closeSource, flags);
    if (spans.length === 0) return text;
    let out = '';
    let last = 0;
    for (const s of spans) {
        out += text.slice(last, s.start);
        last = s.end;
    }
    out += text.slice(last);
    return out;
}

const BUILTIN_THINK_TAGS = ['thinking', 'think'];

function resolveStripTagList(extraTags = '') {
    const result = [...BUILTIN_THINK_TAGS];
    const seen = new Set(result.map((t) => t.toLowerCase()));
    const extras = Array.isArray(extraTags)
        ? extraTags
        : String(extraTags || '').split(/[\s,，、]+/);
    for (const rawTag of extras) {
        const clean = normalizeWrapTagName(String(rawTag || '')).replace(/^\/+|\/+$/g, '').trim();
        if (!clean) continue;
        const lower = clean.toLowerCase();
        if (seen.has(lower)) continue;
        seen.add(lower);
        result.push(clean);
    }
    return result;
}

function tokenizeTagOccurrences(text, tag) {
    if (!text || !tag) return [];
    const esc = escapeRegex(tag);
    const re = new RegExp(`(<${esc}(?=[\\s>])[^>]*>)|(<\\/${esc}\\s*>)`, 'gi');
    const tokens = [];
    let m;
    while ((m = re.exec(text)) !== null) {
        if (m[0].length === 0) {
            re.lastIndex += 1;
            continue;
        }
        const start = m.index;
        const end = m.index + m[0].length;
        const lineStart = text.lastIndexOf('\n', start - 1);
        const lineEndRaw = text.indexOf('\n', end);
        const lineEnd = lineEndRaw === -1 ? text.length : lineEndRaw;
        const atLineStart = text.slice(lineStart + 1, start).trim() === '';
        const atLineEnd = text.slice(end, lineEnd).trim() === '';
        tokens.push({
            type: m[1] !== undefined ? 'open' : 'close',
            start,
            end,
            atLineStart,
            atLineEnd,
            isStandalone: atLineStart && atLineEnd,
        });
    }
    return tokens;
}

// 面向思考/草稿等块级标签的容错区间查找：
// 1. 块内若误将字面量 </tag> 写进正文行中（例如“不要漏到 </think> 外面去”），
//    会继续延伸至下一个真正块级 <tag>（或文本末尾）前的最后一个 </tag>，避免提前截断。
// 2. 块内若误将字面量 <tag> 写进正文行中，不会因嵌套栈错乱导致无法闭合。
// 3. prefill 缺失开头 <tag> 的孤立 </tag> 仅允许匹配全文第一个 <tag> 之前的前缀，
//    绝不跨过前文正文向前吞噬。
function findBlockTagSpans(text, tag, { includePaired = true, includePrefillOrphan = false, includeUnclosedTail = false } = {}) {
    const tokens = tokenizeTagOccurrences(text, tag);
    if (tokens.length === 0) return [];

    const spans = [];
    const firstOpenIdx = tokens.findIndex((t) => t.type === 'open');
    const prefillLimit = firstOpenIdx === -1 ? tokens.length : firstOpenIdx;

    if (includePrefillOrphan && prefillLimit > 0) {
        let lastOrphanClose = null;
        for (let k = 0; k < prefillLimit; k++) {
            if (tokens[k].type === 'close') lastOrphanClose = tokens[k];
        }
        if (lastOrphanClose) {
            spans.push({
                start: 0,
                innerStart: 0,
                innerEnd: lastOrphanClose.start,
                end: lastOrphanClose.end,
                kind: 'prefill_orphan',
            });
        }
    }

    if (firstOpenIdx === -1) return spans;

    let i = firstOpenIdx;
    while (i < tokens.length) {
        if (tokens[i].type !== 'open') {
            i++;
            continue;
        }
        const openTok = tokens[i];
        let lastCloseIdx = -1;
        let lastStandaloneCloseIdx = -1;
        let restartedAt = -1;

        for (let j = i + 1; j < tokens.length; j++) {
            const tok = tokens[j];
            if (tok.type === 'close') {
                lastCloseIdx = j;
                if (tok.isStandalone || tok.atLineStart) {
                    lastStandaloneCloseIdx = j;
                }
                continue;
            }
            // tok.type === 'open'
            if (lastCloseIdx === -1) {
                // 若前一个开标签只是行中提及，而现在遇到了真正的行首开标签，放弃行中假开标签并从此处重启
                if (!openTok.atLineStart && tok.atLineStart) {
                    restartedAt = j;
                    break;
                }
                // 否则视为思考块内提到的字面量 <tag>，忽略继续找闭合
                continue;
            }
            if (tok.atLineStart) {
                // 已经闭合过，且遇到行首新的 <tag>：确认为下一段新块
                break;
            }
            // 已见过闭合，但这个 <tag> 位于行中：
            // 若当前块是独立行开启、此前只见过行中闭合，且后方在下一个行首 <tag> 之前仍有独立行闭合，
            // 说明前面的行中 </tag> 与当前行中 <tag> 均为思考内部字面量提及，继续往后合并。
            if (openTok.isStandalone && lastStandaloneCloseIdx === -1) {
                let hasLaterStandaloneClose = false;
                for (let k = j + 1; k < tokens.length; k++) {
                    if (tokens[k].type === 'open' && tokens[k].atLineStart) break;
                    if (tokens[k].type === 'close' && (tokens[k].isStandalone || tokens[k].atLineStart)) {
                        hasLaterStandaloneClose = true;
                        break;
                    }
                }
                if (hasLaterStandaloneClose) continue;
            }
            break;
        }

        if (restartedAt !== -1) {
            i = restartedAt;
            continue;
        }

        if (lastCloseIdx !== -1) {
            if (includePaired) {
                spans.push({
                    start: openTok.start,
                    innerStart: openTok.end,
                    innerEnd: tokens[lastCloseIdx].start,
                    end: tokens[lastCloseIdx].end,
                    kind: 'paired',
                });
            }
            i = lastCloseIdx + 1;
        } else {
            if (includeUnclosedTail && (openTok.atLineStart || openTok.start === 0)) {
                spans.push({
                    start: openTok.start,
                    innerStart: openTok.end,
                    innerEnd: text.length,
                    end: text.length,
                    kind: 'unclosed_tail',
                });
            }
            break;
        }
    }

    return spans;
}

function mergeTagSpans(spans) {
    if (!Array.isArray(spans) || spans.length === 0) return [];
    const sorted = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
    const merged = [{ ...sorted[0] }];
    for (let i = 1; i < sorted.length; i++) {
        const prev = merged[merged.length - 1];
        const cur = sorted[i];
        if (cur.start <= prev.end) {
            if (cur.end > prev.end) {
                prev.end = cur.end;
                prev.innerEnd = cur.innerEnd;
            }
        } else {
            merged.push({ ...cur });
        }
    }
    return merged;
}

function collectStripTagSpans(raw, extraTags = '') {
    if (!raw || typeof raw !== 'string') return [];
    const tags = resolveStripTagList(extraTags);

    // 1) 先汇总所有标签的正常闭合块，避免某标签块内提及另一标签字面量时触发误删
    const pairedSpans = [];
    for (const tag of tags) {
        pairedSpans.push(...findBlockTagSpans(raw, tag, { includePaired: true }));
    }
    const mergedPaired = mergeTagSpans(pairedSpans);

    const extraSpans = [];
    // 2) Prefill 兜底：仅作用于全文第一个已配对块之前的前缀
    const firstPairedStart = mergedPaired.length > 0 ? mergedPaired[0].start : raw.length;
    if (firstPairedStart > 0) {
        const prefix = raw.slice(0, firstPairedStart);
        for (const tag of tags) {
            extraSpans.push(...findBlockTagSpans(prefix, tag, {
                includePaired: false,
                includePrefillOrphan: true,
            }));
        }
    }

    // 3) 未闭合尾部兜底：仅检查最后一个已配对块之后的行首/段首开标签
    const lastPairedEnd = mergedPaired.length > 0 ? mergedPaired[mergedPaired.length - 1].end : 0;
    if (lastPairedEnd < raw.length) {
        const tail = raw.slice(lastPairedEnd);
        for (const tag of tags) {
            const unclosed = findBlockTagSpans(tail, tag, {
                includePaired: false,
                includeUnclosedTail: true,
            });
            for (const s of unclosed) {
                extraSpans.push({
                    ...s,
                    start: s.start + lastPairedEnd,
                    innerStart: s.innerStart + lastPairedEnd,
                    innerEnd: s.innerEnd + lastPairedEnd,
                    end: s.end + lastPairedEnd,
                });
            }
        }
    }

    return mergeTagSpans([...mergedPaired, ...extraSpans]);
}

// 从模型输出中抽取 <think> / <thinking>（及可选自定义剥离标签）内容（仅用于控制台展示，不参与替换）。
function extractThink(response, extraTags = '') {
    if (!response || typeof response !== 'string') return '';
    const spans = collectStripTagSpans(response, extraTags);
    if (spans.length === 0) return '';
    return spans
        .map((s) => response.slice(s.innerStart, s.innerEnd).trim())
        .filter(Boolean)
        .join('\n\n');
}

function parseEditBlocks(response) {
    const blocks = [];
    if (!response || typeof response !== 'string') return blocks;

    // 只取 <edits> ... </edits> 闭合标签内的内容作为修改依据，标签之外一律忽略。
    const editsMatch = response.match(/<edits>([\s\S]*?)<\/edits>/i);
    if (!editsMatch) return blocks;
    const editsBody = editsMatch[1];

    // 解析 <edit><old>...</old><new>...</new></edit> 块（支持 <search>/<replace>）
    const editTagRegex = /<edit>[\s\S]*?<(?:old|search)>([\s\S]*?)<\/(?:old|search)>[\s\S]*?<(?:new|replace)>([\s\S]*?)<\/(?:new|replace)>[\s\S]*?<\/edit>/gi;
    let match;
    while ((match = editTagRegex.exec(editsBody)) !== null) {
        const search = match[1].trim();
        const replace = match[2].trim();
        if (search.length > 0) {
            blocks.push({ search, replace });
        }
    }

    return blocks;
}

// 精确唯一查找
function findUniqueExact(text, search) {
    if (!search) return { status: 'none' };
    const first = text.indexOf(search);
    if (first === -1) return { status: 'none' };
    if (text.lastIndexOf(search) !== first) return { status: 'ambiguous' };
    return { status: 'unique', index: first, length: search.length };
}

// 用全局正则执行唯一匹配检查（返回 none / unique / ambiguous）
function findUniqueByRegex(text, re) {
    re.lastIndex = 0;
    const first = re.exec(text);
    if (!first || first[0].length === 0) return { status: 'none' };
    const second = re.exec(text);
    if (second && second[0].length > 0) return { status: 'ambiguous' };
    return { status: 'unique', index: first.index, length: first[0].length };
}

// 宽松空白唯一匹配（保留原有“容忍模型插入/删减空白或换行”的能力，并补齐歧义检测）
function looseFindUnique(text, search) {
    const normWhitespace = (s) => s.replace(/\s+/g, ' ').trim();
    const needle = normWhitespace(search);
    if (!needle) return { status: 'none' };
    // 用 \s*（而非 \s+）：中文原文词间通常无空白，模型却可能在 SEARCH 里插入换行。
    const escaped = needle
        .split(' ')
        .map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
        .join('\\s*');
    try {
        const re = new RegExp(escaped, 'g');
        return findUniqueByRegex(text, re);
    } catch (e) {
        return { status: 'none' };
    }
}

// 字符二元组 Sørensen-Dice 相似度（用于收缩匹配时的周边上下文一致性校验）
function bigramDiceSimilarity(a, b) {
    const na = a.replace(/\s+/g, '');
    const nb = b.replace(/\s+/g, '');
    if (!na && !nb) return 1;
    if (!na || !nb) return 0;
    if (na === nb) return 1;
    if (na.length < 2 || nb.length < 2) {
        return na === nb ? 1 : 0;
    }
    const counts = new Map();
    for (let i = 0; i < na.length - 1; i++) {
        const bg = na.slice(i, i + 2);
        counts.set(bg, (counts.get(bg) || 0) + 1);
    }
    let overlap = 0;
    for (let i = 0; i < nb.length - 1; i++) {
        const bg = nb.slice(i, i + 2);
        const c = counts.get(bg) || 0;
        if (c > 0) {
            overlap++;
            counts.set(bg, c - 1);
        }
    }
    return (2 * overlap) / ((na.length - 1) + (nb.length - 1));
}

// 校验被裁剪掉的前后缀在原文对应周边是否与 search 一致，防止短锚点误命中其他段落
function verifySurroundingContext(haystack, matchStart, matchEnd, fullSearch, leftDiscardLen, rightDiscardLen) {
    const THRESHOLD = 0.65;
    if (leftDiscardLen > 0) {
        const expectedLeft = fullSearch.slice(0, leftDiscardLen);
        if (expectedLeft.replace(/\s+/g, '').length >= 4) {
            const exactStart = Math.max(0, matchStart - leftDiscardLen);
            const pad = Math.min(6, Math.ceil(leftDiscardLen * 0.2) + 2);
            const wideStart = Math.max(0, matchStart - leftDiscardLen - pad);
            const simExact = bigramDiceSimilarity(expectedLeft, haystack.slice(exactStart, matchStart));
            const simWide = bigramDiceSimilarity(expectedLeft, haystack.slice(wideStart, matchStart));
            if (Math.max(simExact, simWide) < THRESHOLD) return false;
        }
    }
    if (rightDiscardLen > 0) {
        const expectedRight = fullSearch.slice(fullSearch.length - rightDiscardLen);
        if (expectedRight.replace(/\s+/g, '').length >= 4) {
            const exactEnd = Math.min(haystack.length, matchEnd + rightDiscardLen);
            const pad = Math.min(6, Math.ceil(rightDiscardLen * 0.2) + 2);
            const wideEnd = Math.min(haystack.length, matchEnd + rightDiscardLen + pad);
            const simExact = bigramDiceSimilarity(expectedRight, haystack.slice(matchEnd, exactEnd));
            const simWide = bigramDiceSimilarity(expectedRight, haystack.slice(matchEnd, wideEnd));
            if (Math.max(simExact, simWide) < THRESHOLD) return false;
        }
    }
    return true;
}

// 策略 1：公共前后缀收缩（Diff-Core Shrinking）
// 当模型把未改动的长句/对话一起抄进 <old>/<new> 并在远处写错标点时，
// 提取实际变更核心 + 最小唯一上下文锚点，避开远处误抄符号且完全保留原文标点。
function findByDiffCoreShrinking(haystack, search, replace) {
    if (!search || search === replace) return { status: 'none' };

    const minLen = Math.min(search.length, replace.length);
    let prefixLen = 0;
    while (prefixLen < minLen && search[prefixLen] === replace[prefixLen]) {
        prefixLen++;
    }
    let suffixLen = 0;
    while (
        suffixLen < (minLen - prefixLen) &&
        search[search.length - 1 - suffixLen] === replace[replace.length - 1 - suffixLen]
    ) {
        suffixLen++;
    }
    if (prefixLen === 0 && suffixLen === 0) return { status: 'none' };

    const searchNonWsLen = search.replace(/\s+/g, '').length;
    const minAnchorNonWs = Math.min(searchNonWsLen, 6);

    const candidates = [];
    const seen = new Set();
    const addCandidate = (l, r) => {
        const cl = Math.min(Math.max(0, l), prefixLen);
        const cr = Math.min(Math.max(0, r), suffixLen);
        if (cl === prefixLen && cr === suffixLen) return; // 与全文相同，前面已尝试过
        const key = `${cl}:${cr}`;
        if (!seen.has(key)) {
            seen.add(key);
            candidates.push([cl, cr]);
        }
    };

    // 先尝试双侧均衡窗口（先中等再扩展，再试更紧凑的窗口避开近处错字）
    for (const k of [6, 10, 16, 24, 36, 4, 3, 2]) {
        addCandidate(k, k);
    }
    // 再尝试单侧锚定窗口（应对错标点紧挨着变更点左侧或右侧的情况）
    for (const l of [0, 1, 2]) {
        for (const r of [8, 14, 24, suffixLen]) {
            addCandidate(l, r);
        }
    }
    for (const r of [0, 1, 2]) {
        for (const l of [8, 14, 24, prefixLen]) {
            addCandidate(l, r);
        }
    }

    for (const [l, r] of candidates) {
        const leftDiscard = prefixLen - l;
        const rightDiscard = suffixLen - r;
        const subSearch = search.slice(leftDiscard, search.length - rightDiscard);
        const subReplace = replace.slice(leftDiscard, replace.length - rightDiscard);

        if (!subSearch || subSearch.replace(/\s+/g, '').length < minAnchorNonWs) continue;

        let hit = findUniqueExact(haystack, subSearch);
        if (hit.status === 'none') {
            hit = looseFindUnique(haystack, subSearch);
        }
        if (hit.status === 'unique') {
            const matchStart = hit.index;
            const matchEnd = hit.index + hit.length;
            if (verifySurroundingContext(haystack, matchStart, matchEnd, search, leftDiscard, rightDiscard)) {
                return {
                    status: 'applied_shrunk',
                    start: matchStart,
                    end: matchEnd,
                    replacement: subReplace,
                    matchedSearch: subSearch,
                };
            }
        }
    }

    return { status: 'none' };
}

// 标点等价类定义（用于标点归一化匹配与字符级对齐评分）
const PUNCT_TOKEN_RE = /(?:\.{2,6}|…+|。{2,6}|—+|--+|–+|[-~～,，:：;；、。．.!！?？"'“”‘’「」『』（）()【】\[\]])/g;
const SINGLE_PUNCT_RE = /[-~～,，:：;；、。．.!！?？"'“”‘’「」『』（）()【】\[\]…—–]/;

function getPunctGroupId(ch) {
    if (/^[,，:：;；、]$/.test(ch)) return 'pause';
    if (/^["'“”‘’「」『』]$/.test(ch)) return 'quote';
    if (/^[.。．…]$/.test(ch)) return 'dot';
    if (/^[!！]$/.test(ch)) return 'excl';
    if (/^[?？]$/.test(ch)) return 'quest';
    if (/^[—–-]$/.test(ch)) return 'dash';
    if (/^[（(]$/.test(ch)) return 'lparen';
    if (/^[）)]$/.test(ch)) return 'rparen';
    if (/^[【\[]$/.test(ch)) return 'lbrack';
    if (/^[】\]]$/.test(ch)) return 'rbrack';
    if (/^[~～]$/.test(ch)) return 'tilde';
    return '';
}

function punctTokenToRegex(token) {
    if (/^(?:\.{2,6}|…+|。{2,6})$/.test(token)) return '(?:…+|\\.{2,6}|。{2,6})';
    if (/^(?:—+|--+|–+|-)$/.test(token)) return '(?:—+|--+|–+|-)';
    if (/^[,，:：;；、]$/.test(token)) return '[,，:：;；、]';
    if (/^["'“”‘’「」『』]$/.test(token)) return '["\'“”‘’「」『』]';
    if (/^[!！]$/.test(token)) return '[!！]';
    if (/^[?？]$/.test(token)) return '[?？]';
    if (/^[。．.]$/.test(token)) return '[。．.]';
    if (/^[（(]$/.test(token)) return '[（(]';
    if (/^[）)]$/.test(token)) return '[）)]';
    if (/^[【\[]$/.test(token)) return '[【\\[]';
    if (/^[】\]]$/.test(token)) return '[】\\]]';
    if (/^[~～]$/.test(token)) return '[~～]';
    return escapeRegex(token);
}

// 策略 2a：易混标点等价类唯一匹配（全半角、，/：/；/、、「」/“”、……/...、——/-- 等）
function findPunctNormalizedUnique(haystack, search) {
    if (!search) return { status: 'none' };
    const wsGap = search.includes('\n') ? '\\s*' : '[^\\S\\n]*';
    const tokens = [];
    let i = 0;
    while (i < search.length) {
        if (/\s/.test(search[i])) {
            while (i < search.length && /\s/.test(search[i])) i++;
            continue;
        }
        PUNCT_TOKEN_RE.lastIndex = i;
        const m = PUNCT_TOKEN_RE.exec(search);
        if (m && m.index === i) {
            tokens.push(punctTokenToRegex(m[0]));
            i += m[0].length;
        } else {
            const ch = String.fromCodePoint(search.codePointAt(i));
            tokens.push(escapeRegex(ch));
            i += ch.length;
        }
    }
    if (tokens.length === 0) return { status: 'none' };
    try {
        const re = new RegExp(tokens.join(wsGap), 'g');
        const hit = findUniqueByRegex(haystack, re);
        if (hit.status === 'unique') {
            const rawSlice = haystack.slice(hit.index, hit.index + hit.length);
            if (!search.includes('\n') && rawSlice.includes('\n\n')) {
                return { status: 'none' };
            }
        }
        return hit;
    } catch {
        return { status: 'none' };
    }
}

// 策略 2b：宽标点容错唯一匹配（兼容如 。↔， 互换或模型漏抄/多抄个别逗号，要求至少 6 个实义字）
function findPunctBroadUnique(haystack, search) {
    if (!search) return { status: 'none' };
    const hasNewline = search.includes('\n');
    const wsGap = hasNewline ? '\\s*' : '[^\\S\\n]*';

    // 将 search 拆成 token：'punct' | 'ws' | 'char'
    const rawTokens = [];
    let i = 0;
    while (i < search.length) {
        if (/\s/.test(search[i])) {
            while (i < search.length && /\s/.test(search[i])) i++;
            rawTokens.push({ type: 'ws' });
            continue;
        }
        PUNCT_TOKEN_RE.lastIndex = i;
        const m = PUNCT_TOKEN_RE.exec(search);
        if (m && m.index === i) {
            rawTokens.push({ type: 'punct', value: m[0] });
            i += m[0].length;
        } else {
            const ch = String.fromCodePoint(search.codePointAt(i));
            rawTokens.push({ type: 'char', value: ch });
            i += ch.length;
        }
    }

    const firstCharIdx = rawTokens.findIndex((t) => t.type === 'char');
    let lastCharIdx = -1;
    for (let k = rawTokens.length - 1; k >= 0; k--) {
        if (rawTokens[k].type === 'char') {
            lastCharIdx = k;
            break;
        }
    }
    if (firstCharIdx === -1 || lastCharIdx === -1) return { status: 'none' };

    const contentCharCount = rawTokens.filter((t) => t.type === 'char').length;
    if (contentCharCount < 6) return { status: 'none' };

    const edgePunctToOptionalRegex = (tok) => {
        if (/^["'“”‘’「」『』]$/.test(tok)) return '["\'“”‘’「」『』]?';
        if (/^(?:\.{2,6}|…+|。{2,6})$/.test(tok)) return '(?:…+|\\.{2,6}|。{2,6})?';
        if (/^(?:—+|--+|–+|-)$/.test(tok)) return '(?:—+|--+|–+|-)?';
        if (/^[（(【\[]$/.test(tok)) return '[（(【\\[]?';
        if (/^[）)】\]]$/.test(tok)) return '[）)】\\]]?';
        return '[,，。．.!！?？:：;；、~～]?';
    };

    const parts = [];
    // 首部标点（保持引号/非引号类型隔离，避免吞掉前一句句末标点）
    for (let k = 0; k < firstCharIdx; k++) {
        if (rawTokens[k].type === 'punct') {
            parts.push(edgePunctToOptionalRegex(rawTokens[k].value));
            parts.push(wsGap);
        }
    }

    // 主体：实义字精确匹配，中间标点/空白区宽容匹配
    const punctGap = hasNewline ? '(?:\\s|[\\p{P}\\p{S}]){0,8}' : '(?:[^\\S\\n]|[\\p{P}\\p{S}]){0,6}';
    const softOptGap = hasNewline ? '(?:\\s|[,，:：;；、—\\-–]){0,2}' : '(?:[^\\S\\n]|[,，:：;；、—\\-–]){0,2}';
    let k = firstCharIdx;
    while (k <= lastCharIdx) {
        if (rawTokens[k].type === 'char') {
            parts.push(escapeRegex(rawTokens[k].value));
            if (k < lastCharIdx && rawTokens[k + 1].type === 'char') {
                parts.push(softOptGap);
            }
            k++;
        } else {
            while (k <= lastCharIdx && rawTokens[k].type !== 'char') k++;
            parts.push(punctGap);
        }
    }

    // 尾部标点（按类型可选匹配，避免句号吞掉后续引号）
    for (let t = lastCharIdx + 1; t < rawTokens.length; t++) {
        if (rawTokens[t].type === 'punct') {
            parts.push(wsGap);
            parts.push(edgePunctToOptionalRegex(rawTokens[t].value));
        }
    }

    try {
        const re = new RegExp(parts.join(''), 'gu');
        const hit = findUniqueByRegex(haystack, re);
        if (hit.status !== 'unique') return hit;

        const rawSlice = haystack.slice(hit.index, hit.index + hit.length);
        if (!hasNewline && rawSlice.includes('\n\n')) return { status: 'none' };
        if (Math.abs(rawSlice.length - search.length) > Math.max(4, Math.ceil(search.length * 0.25))) {
            return { status: 'none' };
        }
        return hit;
    } catch {
        return { status: 'none' };
    }
}

// 计算 search[0..m] 各边界在 rawSlice[0..n] 中的单调起止位置 startMap / endMap
// 若 rawSlice 在边界 si 处存在 search 漏抄的额外字符（如逗号或省略号多出的点），
// startMap[si] 指向额外字符之前，endMap[si] 指向额外字符之后。
function buildRawBoundaryMap(search, rawSlice) {
    const m = search.length;
    const n = rawSlice.length;
    const startMap = new Int32Array(m + 1);
    const endMap = new Int32Array(m + 1);
    startMap[0] = 0;
    endMap[0] = 0;
    startMap[m] = n;
    endMap[m] = n;
    if (m === 0) {
        endMap[0] = n;
        return { startMap, endMap };
    }
    if (n === 0) {
        startMap.fill(0);
        endMap.fill(0);
        return { startMap, endMap };
    }

    // 尺寸超限保护：回退到按比例线性映射
    if (m * n > 250000) {
        for (let i = 1; i < m; i++) {
            const p = Math.round((i * n) / m);
            startMap[i] = p;
            endMap[i] = p;
        }
        return { startMap, endMap };
    }

    const cols = n + 1;
    const dp = new Float32Array((m + 1) * cols);
    const dir = new Uint8Array((m + 1) * cols); // 1=diag(eq/sub), 2=up(del from search), 3=left(ins in raw)

    const delCost = (ch) => (/\s/.test(ch) || SINGLE_PUNCT_RE.test(ch) ? 0.9 : 1.5);
    const insCost = (ch) => (/\s/.test(ch) || SINGLE_PUNCT_RE.test(ch) ? 0.9 : 1.5);
    const subCost = (a, b) => {
        if (a === b) return 0;
        const ga = getPunctGroupId(a);
        const gb = getPunctGroupId(b);
        if (ga && ga === gb) return 0.4;
        const pa = /\s/.test(a) || SINGLE_PUNCT_RE.test(a);
        const pb = /\s/.test(b) || SINGLE_PUNCT_RE.test(b);
        if (pa && pb) return 0.8;
        return 2.5;
    };

    for (let i = 1; i <= m; i++) {
        dp[i * cols] = dp[(i - 1) * cols] + delCost(search[i - 1]);
        dir[i * cols] = 2;
    }
    for (let j = 1; j <= n; j++) {
        dp[j] = dp[j - 1] + insCost(rawSlice[j - 1]);
        dir[j] = 3;
    }

    for (let i = 1; i <= m; i++) {
        const a = search[i - 1];
        const rowOff = i * cols;
        const prevRowOff = (i - 1) * cols;
        for (let j = 1; j <= n; j++) {
            const b = rawSlice[j - 1];
            const cDiag = dp[prevRowOff + (j - 1)] + subCost(a, b);
            const cUp = dp[prevRowOff + j] + delCost(a);
            const cLeft = dp[rowOff + (j - 1)] + insCost(b);

            if (cDiag <= cUp && cDiag <= cLeft) {
                dp[rowOff + j] = cDiag;
                dir[rowOff + j] = 1;
            } else if (cUp <= cLeft) {
                dp[rowOff + j] = cUp;
                dir[rowOff + j] = 2;
            } else {
                dp[rowOff + j] = cLeft;
                dir[rowOff + j] = 3;
            }
        }
    }

    // 回溯对齐路径
    const steps = [];
    let i = m;
    let j = n;
    while (i > 0 || j > 0) {
        const d = dir[i * cols + j];
        if (d === 1) {
            steps.push(1);
            i--;
            j--;
        } else if (d === 2) {
            steps.push(2);
            i--;
        } else {
            steps.push(3);
            j--;
        }
    }

    let si = 0;
    let ri = 0;
    startMap[0] = 0;
    endMap[0] = 0;
    for (let k = steps.length - 1; k >= 0; k--) {
        const st = steps[k];
        if (st === 1) {
            si++;
            ri++;
            startMap[si] = ri;
            endMap[si] = ri;
        } else if (st === 2) {
            si++;
            startMap[si] = ri;
            endMap[si] = ri;
        } else {
            ri++;
            endMap[si] = ri;
        }
    }
    startMap[0] = 0;
    endMap[m] = n;
    return { startMap, endMap };
}

// 计算 search -> replace 的字符级编辑序列（先剥离公共前后缀以减小 DP 规模）
function computeCharDiffOps(search, replace) {
    const minLen = Math.min(search.length, replace.length);
    let prefixLen = 0;
    while (prefixLen < minLen && search[prefixLen] === replace[prefixLen]) {
        prefixLen++;
    }
    let suffixLen = 0;
    while (
        suffixLen < (minLen - prefixLen) &&
        search[search.length - 1 - suffixLen] === replace[replace.length - 1 - suffixLen]
    ) {
        suffixLen++;
    }

    const ops = [];
    if (prefixLen > 0) {
        ops.push({ type: 'equal', sStart: 0, sEnd: prefixLen });
    }

    const midSStart = prefixLen;
    const midSEnd = search.length - suffixLen;
    const midRStart = prefixLen;
    const midREnd = replace.length - suffixLen;
    const m = midSEnd - midSStart;
    const n = midREnd - midRStart;

    if (m === 0 && n > 0) {
        ops.push({ type: 'insert', text: replace.slice(midRStart, midREnd) });
    } else if (n === 0 && m > 0) {
        ops.push({ type: 'delete', sStart: midSStart, sEnd: midSEnd });
    } else if (m > 0 && n > 0) {
        if (m * n > 250000) {
            ops.push({ type: 'delete', sStart: midSStart, sEnd: midSEnd });
            ops.push({ type: 'insert', text: replace.slice(midRStart, midREnd) });
        } else {
            // LCS 动态规划（只允许精确相等、删除、插入）
            const cols = n + 1;
            const dp = new Int32Array((m + 1) * cols);
            for (let i = 1; i <= m; i++) {
                const a = search[midSStart + i - 1];
                const rowOff = i * cols;
                const prevRowOff = (i - 1) * cols;
                for (let j = 1; j <= n; j++) {
                    if (a === replace[midRStart + j - 1]) {
                        dp[rowOff + j] = dp[prevRowOff + (j - 1)] + 1;
                    } else {
                        const up = dp[prevRowOff + j];
                        const left = dp[rowOff + (j - 1)];
                        dp[rowOff + j] = up >= left ? up : left;
                    }
                }
            }
            const revOps = [];
            let i = m;
            let j = n;
            while (i > 0 || j > 0) {
                if (i > 0 && j > 0 && search[midSStart + i - 1] === replace[midRStart + j - 1]) {
                    revOps.push({ type: 'equal', sStart: midSStart + i - 1, sEnd: midSStart + i });
                    i--;
                    j--;
                } else if (j > 0 && (i === 0 || dp[i * cols + (j - 1)] >= dp[(i - 1) * cols + j])) {
                    revOps.push({ type: 'insert', text: replace[midRStart + j - 1] });
                    j--;
                } else {
                    revOps.push({ type: 'delete', sStart: midSStart + i - 1, sEnd: midSStart + i });
                    i--;
                }
            }
            for (let k = revOps.length - 1; k >= 0; k--) {
                const op = revOps[k];
                const prev = ops[ops.length - 1];
                if (prev && prev.type === op.type) {
                    if (op.type === 'insert') prev.text += op.text;
                    else prev.sEnd = op.sEnd;
                } else {
                    ops.push(op);
                }
            }
        }
    }

    if (suffixLen > 0) {
        const sStart = search.length - suffixLen;
        const prev = ops[ops.length - 1];
        if (prev && prev.type === 'equal' && prev.sEnd === sStart) {
            prev.sEnd = search.length;
        } else {
            ops.push({ type: 'equal', sStart, sEnd: search.length });
        }
    }

    return ops;
}

// 将 search -> replace 的实际差异迁移到模糊命中的原文片段 rawSlice 上，
// 未改动区间直接沿用 rawSlice 的真实字符，避免把模型抄错的标点写回正文。
function applyDiffPreservingOriginal(rawSlice, search, replace) {
    if (replace === '') return '';
    if (rawSlice === search) return replace;

    const { startMap, endMap } = buildRawBoundaryMap(search, rawSlice);
    const ops = computeCharDiffOps(search, replace);

    let out = '';
    let rawCursor = 0;
    for (const op of ops) {
        if (op.type === 'equal') {
            const targetEnd = endMap[op.sEnd];
            if (targetEnd > rawCursor) {
                out += rawSlice.slice(rawCursor, targetEnd);
                rawCursor = targetEnd;
            }
        } else if (op.type === 'insert') {
            out += op.text;
        } else if (op.type === 'delete') {
            // 仅跳过被删除部分本身，保留紧随其后但模型漏抄的原文标点（如逗号）；
            // 若多出字符与被删末字属同组标点（如 ... 对比 …… 多出的点），则一并删除。
            let skipTo = startMap[op.sEnd];
            if (op.sEnd === search.length) {
                skipTo = endMap[op.sEnd];
            } else {
                const lastDelGroup = op.sEnd > op.sStart ? getPunctGroupId(search[op.sEnd - 1]) : '';
                while (skipTo < endMap[op.sEnd] && lastDelGroup && getPunctGroupId(rawSlice[skipTo]) === lastDelGroup) {
                    skipTo++;
                }
            }
            if (skipTo > rawCursor) rawCursor = skipTo;
        }
    }
    return out;
}

// 统一的分层匹配入口（可同时用于原文与剥离排除标签后的 cleaned 文本）
// 优先级：L1 精确 -> L2 宽松空白 -> L3 公共前后缀收缩 -> L4a 易混标点归一化 -> L4b 宽标点容错
function matchEditOnText(haystack, searchCandidates, replace) {
    // L1: 精确匹配
    for (const cand of searchCandidates) {
        const hit = findUniqueExact(haystack, cand);
        if (hit.status === 'unique') {
            return {
                status: 'applied',
                start: hit.index,
                end: hit.index + hit.length,
                replacement: replace,
                matchedSearch: cand,
            };
        }
        if (hit.status === 'ambiguous') {
            return { status: 'ambiguous', matchedSearch: cand };
        }
    }

    // L2: 宽松空白匹配
    for (const cand of searchCandidates) {
        const hit = looseFindUnique(haystack, cand);
        if (hit.status === 'unique') {
            return {
                status: 'applied_loose',
                start: hit.index,
                end: hit.index + hit.length,
                replacement: replace,
                matchedSearch: cand,
            };
        }
        if (hit.status === 'ambiguous') {
            return { status: 'ambiguous', matchedSearch: cand };
        }
    }

    // L3: 公共前后缀收缩（避开模型照抄长句远处写错的标点）
    for (const cand of searchCandidates) {
        const hit = findByDiffCoreShrinking(haystack, cand, replace);
        if (hit.status === 'applied_shrunk') {
            return hit;
        }
    }

    // L4a: 易混标点等价类归一化匹配 + 保留原文标点
    for (const cand of searchCandidates) {
        const hit = findPunctNormalizedUnique(haystack, cand);
        if (hit.status === 'unique') {
            const rawSlice = haystack.slice(hit.index, hit.index + hit.length);
            const preserved = applyDiffPreservingOriginal(rawSlice, cand, replace);
            return {
                status: 'applied_punct_fuzzy',
                start: hit.index,
                end: hit.index + hit.length,
                replacement: preserved,
                matchedSearch: cand,
            };
        }
        if (hit.status === 'ambiguous') {
            return { status: 'ambiguous', matchedSearch: cand };
        }
    }

    // L4b: 宽标点容错匹配 + 保留原文标点（兜底跨类标点误抄或漏抄逗号）
    for (const cand of searchCandidates) {
        const hit = findPunctBroadUnique(haystack, cand);
        if (hit.status === 'unique') {
            const rawSlice = haystack.slice(hit.index, hit.index + hit.length);
            const preserved = applyDiffPreservingOriginal(rawSlice, cand, replace);
            return {
                status: 'applied_punct_fuzzy',
                start: hit.index,
                end: hit.index + hit.length,
                replacement: preserved,
                matchedSearch: cand,
            };
        }
        if (hit.status === 'ambiguous') {
            return { status: 'ambiguous', matchedSearch: cand };
        }
    }

    return { status: 'not_found' };
}

// 从标签字符串或模板中提取纯标签名（如 <repeat>$1</repeat> 或 repeat -> repeat）
function extractTagName(tagInput) {
    if (!tagInput || typeof tagInput !== 'string') return '';
    const m = tagInput.match(/<\/?([a-zA-Z0-9_\-一-龥]+)/);
    return m ? m[1] : tagInput.trim().replace(/[<>]/g, '');
}

// 脱去可能被大模型在 <old> 或 <new> 中带入的临时标记标签（如 <clichés>、<repeat>）
function stripInjectedTags(s, settings = null) {
    if (!s || typeof s !== 'string') return s;
    const tagNames = new Set(['clich[eé]s', 'cliches', 'repeat']);
    if (settings) {
        const defaultTag = extractTagName(settings.repeatTag);
        if (defaultTag) tagNames.add(escapeRegex(defaultTag));
        const defaultInjectTag = extractTagName(settings.repeatInjectTag);
        if (defaultInjectTag) tagNames.add(escapeRegex(defaultInjectTag));
        if (Array.isArray(settings.repeatRules)) {
            for (const r of settings.repeatRules) {
                const rTag = extractTagName(r?.tag);
                if (rTag) tagNames.add(escapeRegex(rTag));
                const rInjectTag = extractTagName(r?.injectTag);
                if (rInjectTag) tagNames.add(escapeRegex(rInjectTag));
            }
        }
    }
    const tagPattern = Array.from(tagNames).filter(Boolean).join('|');
    if (!tagPattern) return s;
    try {
        const re = new RegExp(`</?(?:${tagPattern})(?:\\s[^>]*)?>`, 'gi');
        return s.replace(re, '');
    } catch {
        return s.replace(/<\/?(clich[eé]s|repeat)>/gi, '');
    }
}

// 归一化单条净化规则，兼容旧版 { start, end } 与新版正则模式 { mode: 'regex', pattern }
function normalizePurgeRule(r) {
    if (!r || typeof r !== 'object') {
        return { mode: 'pair', start: '', end: '', pattern: '' };
    }
    return {
        mode: r.mode === 'regex' ? 'regex' : 'pair',
        start: String(r.start ?? ''),
        end: String(r.end ?? ''),
        pattern: String(r.pattern ?? ''),
    };
}

// 计算单条净化规则在文本中的命中区间（符号对或正则）
function findPurgeRuleSpans(raw, rule) {
    if (!raw || !rule || typeof rule !== 'object') return [];
    if (rule.mode === 'regex') {
        const pattern = String(rule.pattern ?? '').trim();
        if (!pattern) return [];
        try {
            const re = parseRegexPattern(pattern);
            if (!re) return [];
            const spans = [];
            re.lastIndex = 0;
            let m;
            while ((m = re.exec(raw)) !== null) {
                if (m[0].length === 0) {
                    re.lastIndex++;
                    continue;
                }
                spans.push({ start: m.index, end: m.index + m[0].length });
            }
            return spans;
        } catch (e) {
            console.warn(`${LOG} 正则净化规则解析失败 [${pattern}]，已跳过。`, e);
            return [];
        }
    }
    const start = String(rule.start ?? '').trim();
    const end = String(rule.end ?? '').trim();
    if (!start || !end) return [];
    try {
        return findPairedSpans(raw, escapeRegex(start), escapeRegex(end), 'g')
            .map((s) => ({ start: s.start, end: s.end }));
    } catch (e) {
        console.warn(`${LOG} 符号对净化正则构造失败，已跳过。`, e);
        return [];
    }
}

// 按顺序执行净化规则（符号对最小匹配删除 / 正则匹配删除）
function applyPurgeRulesToText(text, rules) {
    if (!text || !Array.isArray(rules) || rules.length === 0) return text;
    let out = text;
    for (const rule of rules) {
        if (!rule || typeof rule !== 'object') continue;
        if (rule.mode === 'regex') {
            const pattern = String(rule.pattern ?? '').trim();
            if (!pattern) continue;
            try {
                const re = parseRegexPattern(pattern);
                if (re) {
                    out = out.replace(re, '');
                }
            } catch (e) {
                console.warn(`${LOG} 正则净化规则执行失败 [${pattern}]，已跳过。`, e);
            }
        } else {
            const start = String(rule.start ?? '').trim();
            const end = String(rule.end ?? '').trim();
            if (start && end) {
                try {
                    out = removePairedSpans(out, escapeRegex(start), escapeRegex(end), 'g');
                } catch (e) {
                    console.warn(`${LOG} 符号对净化正则构造失败，已跳过。`, e);
                }
            }
        }
    }
    return out;
}

// 获取所有需要被穿透处理的排除块配对规则（支持设置中的 excludeTags、purgeRules，并兜底常规思考标签）
function getExcludedBlockRegexes(settings) {
    const patterns = [];
    if (settings?.excludeEnabled && settings?.excludeTags) {
        const tags = parseTagList(settings.excludeTags);
        for (const tag of tags) {
            const esc = escapeRegex(tag);
            patterns.push({ open: `<${esc}(?=[\\s>])[^>]*>`, close: `<\\/${esc}>`, flags: 'gi' });
        }
    }
    if (settings?.purgeEnabled && Array.isArray(settings?.purgeRules)) {
        for (const rule of settings.purgeRules) {
            if (rule?.mode === 'regex') {
                const pattern = String(rule.pattern ?? '').trim();
                if (pattern) {
                    try {
                        const re = parseRegexPattern(pattern);
                        if (re) patterns.push({ regex: re });
                    } catch (e) {
                        console.warn(`${LOG} 排除块正则净化规则解析失败 [${pattern}]，已跳过。`, e);
                    }
                }
            } else {
                const start = (rule?.start ?? '').trim();
                const end = (rule?.end ?? '').trim();
                if (start && end) {
                    patterns.push({ open: escapeRegex(start), close: escapeRegex(end), flags: 'g' });
                }
            }
        }
    }
    // 无论用户 excludeTags 是否写了 thinking，均加入兜底保障
    patterns.push({ open: '<thinking(?=[\\s>])[^>]*>', close: '<\\/thinking>', flags: 'gi' });
    patterns.push({ open: '<think(?=[\\s>])[^>]*>', close: '<\\/think>', flags: 'gi' });
    return patterns;
}

// 构建干净文本与原文物理下标的映射表
function buildCleanMap(raw, tagPatterns) {
    if (!tagPatterns || tagPatterns.length === 0) {
        return { cleaned: raw, cleanToRaw: Array.from({ length: raw.length + 1 }, (_, i) => i), tagSpans: [] };
    }
    const allSpans = [];
    for (const pat of tagPatterns) {
        if (pat && typeof pat === 'object' && pat.open && pat.close) {
            const spans = findPairedSpans(raw, pat.open, pat.close, pat.flags || 'gi');
            for (const s of spans) allSpans.push({ start: s.start, end: s.end });
        } else if (pat && typeof pat === 'object' && pat.regex instanceof RegExp) {
            const re = new RegExp(pat.regex.source, pat.regex.flags.includes('g') ? pat.regex.flags : `${pat.regex.flags}g`);
            let m;
            while ((m = re.exec(raw)) !== null) {
                if (m[0].length === 0) { re.lastIndex++; continue; }
                allSpans.push({ start: m.index, end: m.index + m[0].length });
            }
        } else if (typeof pat === 'string') {
            const re = new RegExp(pat, 'gi');
            let m;
            while ((m = re.exec(raw)) !== null) {
                if (m[0].length === 0) { re.lastIndex++; continue; }
                allSpans.push({ start: m.index, end: m.index + m[0].length });
            }
        }
    }
    if (allSpans.length === 0) {
        return { cleaned: raw, cleanToRaw: Array.from({ length: raw.length + 1 }, (_, i) => i), tagSpans: [] };
    }
    allSpans.sort((a, b) => a.start - b.start || b.end - a.end);
    const mergedSpans = [];
    let maxEnd = -1;
    for (const s of allSpans) {
        if (s.start >= maxEnd) {
            mergedSpans.push(s);
            maxEnd = s.end;
        }
    }

    let cleaned = '';
    const cleanToRaw = [];
    const tagSpans = [];
    let lastRawIdx = 0;

    for (const span of mergedSpans) {
        const seg = raw.slice(lastRawIdx, span.start);
        for (let i = 0; i < seg.length; i++) {
            cleanToRaw.push(lastRawIdx + i);
        }
        cleaned += seg;
        tagSpans.push({
            start: span.start,
            end: span.end,
            cleanPos: cleaned.length,
            text: raw.slice(span.start, span.end),
        });
        lastRawIdx = span.end;
    }
    const tail = raw.slice(lastRawIdx);
    for (let i = 0; i < tail.length; i++) {
        cleanToRaw.push(lastRawIdx + i);
    }
    cleaned += tail;
    cleanToRaw.push(raw.length);
    return { cleaned, cleanToRaw, tagSpans };
}

function applyEditBlocks(text, blocks, settings = null) {
    let result = text;
    let applied = 0;
    let failed = 0;
    const details = [];

    for (const block of blocks) {
        const rawSearch = block.search;
        let replace = block.replace;
        // 清理 replace 中可能残留的临时标记，避免污染最终正文
        replace = stripInjectedTags(replace, settings);
        // 清理中文标点前可能误带的多余空格（如 "词语 ，" -> "词语，"）
        replace = replace.replace(/\s+([，。！？；：、])/g, '$1');

        // 候选检索串：先用原始 <old>，再兜底脱去大模型可能从提示词带入的临时标记（如 <clichés>/<repeat>）
        const searchCandidates = [rawSearch];
        const strippedSearch = stripInjectedTags(rawSearch, settings);
        if (strippedSearch && strippedSearch !== rawSearch) {
            searchCandidates.push(strippedSearch);
        }

        // 先在当前正文上执行分层匹配（L1 精确 -> L2 宽松空白 -> L3 公共前后缀收缩 -> L4 标点归一化+保留原文标点）
        const directMatch = matchEditOnText(result, searchCandidates, replace);

        if (directMatch.status === 'ambiguous') {
            failed++;
            details.push({ status: 'ambiguous', search: directMatch.matchedSearch || rawSearch, replace });
            continue;
        }

        if (directMatch.status !== 'not_found') {
            result = result.slice(0, directMatch.start) + directMatch.replacement + result.slice(directMatch.end);
            applied++;
            details.push({
                status: directMatch.status,
                search: directMatch.matchedSearch || rawSearch,
                replace: directMatch.replacement,
            });
            continue;
        }

        // 兜底：启用标签穿透与坐标映射匹配（解决正文中途插入思考块/排除标签导致的断裂）
        const tagPatterns = getExcludedBlockRegexes(settings);
        const { cleaned, cleanToRaw, tagSpans } = buildCleanMap(result, tagPatterns);

        if (tagSpans.length > 0) {
            const mappedMatch = matchEditOnText(cleaned, searchCandidates, replace);

            if (mappedMatch.status === 'ambiguous') {
                failed++;
                details.push({ status: 'ambiguous', search: mappedMatch.matchedSearch || rawSearch, replace });
                continue;
            }

            if (mappedMatch.status !== 'not_found') {
                const cleanStart = mappedMatch.start;
                const cleanEnd = mappedMatch.end;
                const rawStart = cleanToRaw[cleanStart];
                const rawEnd = cleanToRaw[cleanEnd];

                // 找出该匹配区间内被截断的排除块（如中途思考块）
                const caughtTags = tagSpans.filter((span) => span.start >= rawStart && span.end <= rawEnd);

                let finalReplace = mappedMatch.replacement;
                if (caughtTags.length > 0) {
                    // 按 cleanPos 降序排序，从后往前插入，确保前面的偏移不被破坏
                    caughtTags.sort((a, b) => b.cleanPos - a.cleanPos);
                    const cleanReplaceBase = finalReplace;
                    for (const tag of caughtTags) {
                        const ratio = (tag.cleanPos - cleanStart) / Math.max(1, cleanEnd - cleanStart);
                        const targetPos = Math.round(cleanReplaceBase.length * Math.max(0, Math.min(1, ratio)));

                        // 优先在 targetPos 附近的标点后断句插回
                        const punctRegex = /[。！？；\n]/g;
                        let bestIdx = -1;
                        let bestDist = Infinity;
                        let pm;
                        while ((pm = punctRegex.exec(cleanReplaceBase)) !== null) {
                            const splitPoint = pm.index + 1;
                            const dist = Math.abs(splitPoint - targetPos);
                            if (dist < bestDist) {
                                bestDist = dist;
                                bestIdx = splitPoint;
                            }
                        }
                        const insertIdx = bestIdx !== -1 ? bestIdx : targetPos;
                        finalReplace = finalReplace.slice(0, insertIdx) + tag.text + finalReplace.slice(insertIdx);
                    }
                }

                result = result.slice(0, rawStart) + finalReplace + result.slice(rawEnd);
                applied++;
                details.push({
                    status: 'applied_tag_preserved',
                    matchMode: mappedMatch.status,
                    search: mappedMatch.matchedSearch || rawSearch,
                    replace: finalReplace,
                });
                continue;
            }
        }

        failed++;
        details.push({ status: 'not_found', search: rawSearch, replace });
    }

    return { result, applied, failed, details };
}

// 转义正则元字符，使任意字符串可作字面量匹配。
function escapeRegex(s) {
    return String(s).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// 把用户填写的标签字符串解析为标签名数组（支持逗号/空格/换行分隔，去掉尖括号）。
function parseTagList(raw) {
    if (!raw || typeof raw !== 'string') return [];
    return raw
        .split(/[\s,，、]+/)
        .map((t) => t.trim().replace(/^<|>$/g, '').trim())
        .filter(Boolean);
}

// 按提取/排除模式从完整正文中得到"交给模型处理的正文"。
// 注意：返回值仅用于喂给模型；实际替换仍作用于完整原文，因此片段匹配不受影响。
//
// 处理顺序：先排除、后提取。
// 原因：若思考段（如 <think>）里本身写有 <content> 等字样，直接提取会从第一个标签
// 误抓到思考里的内容。先把排除标签整块剔除，再在剩余文本里提取，就能避开这种污染。
//
// 闭合配对策略：每个【结束标签】匹配它前面最近的【开始标签】，而不是反过来。
// 区别在于遇到一个多余/残留的开始标签时（例如思考里写了个没配对的 <content>）：
//   - "开始配最近结束" 会从那个杂散开始标签抓起，连同噪声一起吞掉；
//   - "结束配最近开始" 会忽略杂散开始标签，只取真正成对的那段。
// 实现：在捕获体里用负向先行 (?!<tag) 禁止再出现同名开始标签，等效于让结束标签
// 锚定到最近的前一个开始标签。
function buildTextForModel(originalText, settings, prevTexts = [], isHistory = false) {
    const extractTags = settings.extractEnabled ? parseTagList(settings.extractTags) : [];
    const excludeTags = settings.excludeEnabled ? parseTagList(settings.excludeTags) : [];

    let text = originalText;

    // 1) 排除模式（优先）：删除这些标签闭合块（含标签本身），其余保留。
    // 使用基于栈的就近闭合配对，先消除内层已闭合标签对，再闭合外层两端，防止内部出现同名标签对时提前截断导致后半截思考过程残留。
    if (excludeTags.length > 0) {
        for (const tag of excludeTags) {
            const escTag = escapeRegex(tag);
            text = removePairedSpans(text, `<${escTag}(?=[\\s>])[^>]*>`, `<\\/${escTag}>`, 'gi');
        }
    }

    // 2) 提取模式：只保留这些标签闭合内的文本（多个标签/多处出现按顺序拼接）。
    if (extractTags.length > 0) {
        const parts = [];
        for (const tag of extractTags) {
            const escTag = escapeRegex(tag);
            const spans = findPairedSpans(text, `<${escTag}(?=[\\s>])[^>]*>`, `<\\/${escTag}>`, 'gi');
            for (const s of spans) {
                parts.push(text.slice(s.innerStart, s.innerEnd));
            }
        }
        text = parts.join('\n\n');
    }

    // 3) 内容净化（在排除/提取之后执行）：支持符号对删除（如 <!--注释-->）与正则删除（如整行排除）。
    // 放在提取之后，确保被提取出的 <content> 内部噪声也能被清掉。
    if (settings.purgeEnabled && Array.isArray(settings.purgeRules)) {
        text = applyPurgeRulesToText(text, settings.purgeRules);
    }

    // 如果只是历史消息净化，到此结束（不执行后续的正则替换和高频词打标）
    if (isHistory) {
        return text;
    }

    // 4) 正则处理：在交给模型审阅前对待优化正文执行正则替换（如标记八股标签）
    if (settings.regexEnabled && Array.isArray(settings.regexRules)) {
        text = applyRegexRules(text, settings.regexRules);
    }

    // 5) 高频词/重复词检测与打标
    if (settings.repeatEnabled && Array.isArray(settings.repeatRules)) {
        text = applyRepeatRules(text, prevTexts, settings);
    }

    return text;
}

// 解析正则表达式字符串，支持 /pattern/flags（如 /((?:...))/gu）或常规文本
function parseRegexPattern(input) {
    if (!input || typeof input !== 'string') return null;
    const trimmed = input.trim();
    if (!trimmed) return null;

    // 匹配 /pattern/flags 格式
    const match = trimmed.match(/^\/(.*)\/([a-z]*)$/s);
    if (match) {
        const pattern = match[1];
        let flags = match[2];
        if (!flags.includes('g')) flags += 'g';
        return new RegExp(pattern, flags);
    }

    // 未用 // 包裹时，默认按全局 + unicode 处理
    return new RegExp(trimmed, 'gu');
}

// 执行对待优化文本的正则替换规则
function applyRegexRules(text, rules) {
    if (!text || !Array.isArray(rules) || rules.length === 0) return text;
    let result = text;
    for (const rule of rules) {
        const find = (rule?.find ?? '').trim();
        const replace = rule?.replace ?? '';
        if (!find) continue;
        try {
            const re = parseRegexPattern(find);
            if (re) {
                result = result.replace(re, replace);
            }
        } catch (e) {
            console.warn(`${LOG} 正则替换执行失败 [${find}]:`, e);
        }
    }
    return result;
}

// 计算正则表达式在指定文本中的命中次数
function countRegexMatches(re, str) {
    if (!str || !re) return 0;
    try {
        let flags = re.flags;
        if (!flags.includes('g')) flags += 'g';
        const clone = new RegExp(re.source, flags);
        const matches = str.match(clone);
        return matches ? matches.length : 0;
    } catch {
        return 0;
    }
}

// 构造替换模板（如 <repeat>$&</repeat>）
function buildReplaceTemplate(tagConfig, defaultTag) {
    const rawTag = (tagConfig || defaultTag || 'repeat').trim();
    if (!rawTag) return '<repeat>$&</repeat>';
    // 如果用户填了完整模板，如 <clichés>$1</clichés> 或 <repeat>$&</repeat>
    if (rawTag.includes('<') && rawTag.includes('>')) {
        if (rawTag.includes('$1') || rawTag.includes('$&')) {
            return rawTag;
        }
        // 如果用户只填了类似 <repeat>，转换为 <repeat>$&</repeat>
        const cleanTag = rawTag.replace(/[<>/]/g, '').trim() || 'repeat';
        return `<${cleanTag}>$&</${cleanTag}>`;
    }
    // 普通标签名，默认用 $& 全量包裹
    return `<${rawTag}>$&</${rawTag}>`;
}

// 检测指定 offset 位置是否处于 targetTag 标签之内（只防同名标签双套，不影响其他异名标签）
function isInsideTargetTag(fullText, offset, matchLen, targetTag) {
    if (!targetTag || typeof fullText !== 'string' || typeof offset !== 'number') return false;
    const before = fullText.slice(0, offset);
    const esc = escapeRegex(targetTag);
    const openRe = new RegExp(`<${esc}(?:\\s+[^>]*)?>`, 'gi');
    const closeRe = new RegExp(`</${esc}>`, 'gi');
    let lastOpen = -1;
    let lastClose = -1;
    let m;
    while ((m = openRe.exec(before)) !== null) lastOpen = m.index;
    if (lastOpen === -1) return false;
    while ((m = closeRe.exec(before)) !== null) lastClose = m.index;
    if (lastOpen > lastClose) {
        const after = fullText.slice(offset + matchLen);
        const nextCloseRe = new RegExp(`</${esc}>`, 'i');
        return nextCloseRe.test(after);
    }
    return false;
}

// 安全标签替换函数：防止在已有同名标签内嵌套、防止截断已有标签尖括号边界
function replaceSafely(str, re, replaceTpl, targetTag, filterFn) {
    if (!str || !re) return str;
    return str.replace(re, (match, ...args) => {
        // 如果匹配项包含 < 或 >，说明横跨了标签边界，避免切碎已有标签
        if (match.includes('<') || match.includes('>')) {
            return match;
        }
        // 如果传入了过滤器且当前匹配项未通过，保留原样不打标
        if (typeof filterFn === 'function' && !filterFn(match, args)) {
            return match;
        }
        const offset = args[args.length - 2];
        const full = args[args.length - 1];
        // 如果当前位置已经处于 targetTag 同名标签内部，直接返回 match，不再二次包裹
        if (targetTag && isInsideTargetTag(full, offset, match.length, targetTag)) {
            return match;
        }
        const p1 = typeof args[0] === 'string' && args.length > 2 ? args[0] : undefined;
        if (replaceTpl.includes('$1') && p1 !== undefined) {
            return replaceTpl.replace(/\$1/g, p1);
        }
        return replaceTpl.replace(/\$(?:&|1)/g, match);
    });
}

// 后置同名标签折叠收敛（严格仅折叠同名重复标签，如 <repeat><repeat> -> <repeat>）
function collapseIdenticalTags(str, tagName) {
    if (!str || typeof str !== 'string' || !tagName) return str;
    const esc = escapeRegex(tagName);
    const openRe = new RegExp(`(<${esc}(?:\\s+[^>]*)?>)(?:\\s*<${esc}(?:\\s+[^>]*)?>)+`, 'gi');
    const closeRe = new RegExp(`(</${esc}>)(?:\\s*</${esc}>)+`, 'gi');
    return str.replace(openRe, '$1').replace(closeRe, '$1');
}

// 计算所有启用高频词规则中所需回溯的最大前文轮数
function getMaxRepeatRounds(settings) {
    let max = 0;
    if (settings?.repeatEnabled && Array.isArray(settings?.repeatRules)) {
        for (const rule of settings.repeatRules) {
            const tiers = Array.isArray(rule?.tiers) && rule.tiers.length > 0
                ? rule.tiers
                : [{ minCount: rule?.minCount ?? 2, rounds: rule?.rounds ?? 0 }];
            for (const t of tiers) {
                const rRounds = Number.isInteger(Number(t?.rounds)) && Number(t.rounds) > 0 ? Number(t.rounds) : 0;
                if (rRounds > max) {
                    max = rRounds;
                }
            }
        }
    }
    return max;
}

// 执行对待优化文本的高频词/重复词检测与条件打标
function applyRepeatRules(text, prevTexts, settings) {
    if (!text || !Array.isArray(settings.repeatRules) || settings.repeatRules.length === 0) {
        return text;
    }

    const defaultTag = (settings.repeatTag || 'repeat').trim();
    let result = text;
    const allUsedTags = new Set(['repeat', defaultTag]);

    for (const rule of settings.repeatRules) {
        const findStr = (rule?.find ?? '').trim();
        if (!findStr) continue;

        const tiers = Array.isArray(rule?.tiers) && rule.tiers.length > 0
            ? rule.tiers
            : [{ minCount: rule?.minCount ?? 2, rounds: rule?.rounds ?? 0 }];

        const mode = rule?.mode === 'merged' ? 'merged' : 'individual';
        const replaceTpl = buildReplaceTemplate(rule?.tag, defaultTag);
        const cleanTag = extractTagName(replaceTpl) || defaultTag;
        if (cleanTag) allUsedTags.add(cleanTag);

        let re;
        try {
            re = parseRegexPattern(findStr);
        } catch (e) {
            console.warn(`${LOG} 高频词正则解析失败 [${findStr}]:`, e);
            continue;
        }
        if (!re) continue;

        let flags = re.flags;
        if (!flags.includes('g')) flags += 'g';
        const runRe = new RegExp(re.source, flags);

        // 当前待处理文本若连 1 次都没命中该正则，整条规则直接跳过
        const curMatches = text.match(runRe);
        if (!curMatches || curMatches.length === 0) continue;

        if (mode === 'merged') {
            // ==================== 模式 A: 整条合并计数 (适合句式/模式) ====================
            let satisfied = false;
            for (const tier of tiers) {
                const minCount = Number.isInteger(Number(tier?.minCount)) && Number(tier.minCount) > 0
                    ? Number(tier.minCount)
                    : 2;
                const rounds = Number.isInteger(Number(tier?.rounds)) && Number(tier.rounds) >= 0
                    ? Number(tier.rounds)
                    : 0;

                const scopeText = rounds > 0 && Array.isArray(prevTexts) && prevTexts.length > 0
                    ? [...prevTexts.slice(-rounds), text].join('\n')
                    : text;

                const totalMatches = scopeText.match(runRe) || [];
                if (totalMatches.length >= minCount) {
                    satisfied = true;
                    break;
                }
            }

            // 若满足任意阶梯阈值，基于原正则在当前文本命中位置打标
            if (satisfied) {
                try {
                    result = replaceSafely(result, runRe, replaceTpl, cleanTag);
                } catch (e) {
                    console.warn(`${LOG} 句式高频合并打标执行失败 [${findStr}]:`, e);
                }
            }
        } else {
            // ==================== 模式 B: 按词独立计数 (适合 词1|词2|词3 批量词汇) ====================
            const curWordSet = new Set(curMatches);
            const qualifiedSet = new Set();

            for (const tier of tiers) {
                const minCount = Number.isInteger(Number(tier?.minCount)) && Number(tier.minCount) > 0
                    ? Number(tier.minCount)
                    : 2;
                const rounds = Number.isInteger(Number(tier?.rounds)) && Number(tier.rounds) >= 0
                    ? Number(tier.rounds)
                    : 0;

                const scopeText = rounds > 0 && Array.isArray(prevTexts) && prevTexts.length > 0
                    ? [...prevTexts.slice(-rounds), text].join('\n')
                    : text;

                const scopeMatches = scopeText.match(runRe) || [];
                const countMap = new Map();
                for (const m of scopeMatches) {
                    countMap.set(m, (countMap.get(m) || 0) + 1);
                }

                for (const w of curWordSet) {
                    if ((countMap.get(w) || 0) >= minCount) {
                        qualifiedSet.add(w);
                    }
                }
            }

            // 严格基于原正则 runRe 定点打标，仅替换超标集合里的具体匹配项
            if (qualifiedSet.size > 0) {
                try {
                    result = replaceSafely(result, runRe, replaceTpl, cleanTag, (match) => qualifiedSet.has(match));
                } catch (e) {
                    console.warn(`${LOG} 独立词汇高频打标失败 [${findStr}]:`, e);
                }
            }
        }
    }

    // 后置同名标签折叠收敛（严格仅折叠同名重复标签，如 <repeat><repeat> -> <repeat>）
    for (const t of allUsedTags) {
        result = collapseIdenticalTags(result, t);
    }

    return result;
}

// 提取当前消息之前的前 n 轮 AI 回复，并剔除思考与净化符号
function getPreviousAiMessages(chat, currentMessageId, rounds, settings) {
    if (!Array.isArray(chat) || currentMessageId <= 0 || rounds <= 0) return [];
    const prevTexts = [];
    for (let i = currentMessageId - 1; i >= 0; i--) {
        const msg = chat[i];
        if (!msg) continue;
        if (!msg.is_user && !msg.is_system && typeof msg.mes === 'string' && msg.mes.trim()) {
            // 对历史消息进行净化（排除 excludeTags / purgeRules，提取 extractTags，但不执行本回合的正则与高频词打标）
            const cleaned = buildTextForModel(msg.mes, settings, [], true);
            if (cleaned.trim()) {
                prevTexts.unshift(cleaned.trim());
            }
            if (prevTexts.length >= rounds) break;
        }
    }
    return prevTexts;
}

// ===========================================================================
// 主 API 请求前重复词注入拦截器（仅对发往主 API 的临时提示词生效，不改聊天记录）
// ===========================================================================

function sanitizePositiveInt(val, fallback) {
    const n = Number(val);
    return Number.isInteger(n) && n >= 1 ? n : fallback;
}

function mergeSpans(spans) {
    if (!Array.isArray(spans) || spans.length === 0) return [];
    const valid = spans
        .filter((s) => s && Number.isInteger(s.start) && Number.isInteger(s.end) && s.start < s.end)
        .sort((a, b) => a.start - b.start || b.end - a.end);
    if (valid.length === 0) return [];
    const merged = [{ start: valid[0].start, end: valid[0].end }];
    for (let i = 1; i < valid.length; i++) {
        const cur = valid[i];
        const last = merged[merged.length - 1];
        if (cur.start <= last.end) {
            if (cur.end > last.end) last.end = cur.end;
        } else {
            merged.push({ start: cur.start, end: cur.end });
        }
    }
    return merged;
}

function subtractSpans(baseSpans, excludeSpans) {
    if (!Array.isArray(baseSpans) || baseSpans.length === 0) return [];
    if (!Array.isArray(excludeSpans) || excludeSpans.length === 0) {
        return baseSpans.filter((s) => s.start < s.end).map((s) => ({ start: s.start, end: s.end }));
    }
    const result = [];
    for (const base of baseSpans) {
        let cursor = base.start;
        for (const ex of excludeSpans) {
            if (ex.end <= cursor) continue;
            if (ex.start >= base.end) break;
            if (ex.start > cursor) {
                result.push({ start: cursor, end: Math.min(ex.start, base.end) });
            }
            if (ex.end > cursor) {
                cursor = Math.min(ex.end, base.end);
            }
            if (cursor >= base.end) break;
        }
        if (cursor < base.end) {
            result.push({ start: cursor, end: base.end });
        }
    }
    return result;
}

/**
 * Compute character spans eligible for counting and tag injection while
 * preserving excluded blocks, purge spans, and <think>/<thinking> intact.
 */
function getProcessableSpans(raw, settings) {
    if (!raw || typeof raw !== 'string') return [];

    const extractTags = settings?.extractEnabled ? parseTagList(settings.extractTags) : [];
    const extractLower = new Set(extractTags.map((t) => t.toLowerCase()));
    const rawExcluded = [];

    if (settings?.excludeEnabled && settings?.excludeTags) {
        for (const tag of parseTagList(settings.excludeTags)) {
            const esc = escapeRegex(tag);
            for (const s of findPairedSpans(raw, `<${esc}(?=[\\s>])[^>]*>`, `<\\/${esc}>`, 'gi')) {
                rawExcluded.push({ start: s.start, end: s.end });
            }
        }
    }

    // 主 API 在拦截器执行前可能已由 PromptReasoning 把 <think> 注入到 mes 中；除非显式提取，否则一律兜底排除
    for (const fallbackTag of ['thinking', 'think']) {
        if (!extractLower.has(fallbackTag)) {
            for (const s of findPairedSpans(raw, `<${fallbackTag}(?=[\\s>])[^>]*>`, `<\\/${fallbackTag}>`, 'gi')) {
                rawExcluded.push({ start: s.start, end: s.end });
            }
        }
    }

    if (settings?.purgeEnabled && Array.isArray(settings?.purgeRules)) {
        for (const rule of settings.purgeRules) {
            for (const s of findPurgeRuleSpans(raw, rule)) {
                rawExcluded.push({ start: s.start, end: s.end });
            }
        }
    }

    const excluded = mergeSpans(rawExcluded);

    if (extractTags.length > 0) {
        let masked = raw;
        if (excluded.length > 0) {
            const chars = [];
            let cursor = 0;
            for (const ex of excluded) {
                chars.push(raw.slice(cursor, ex.start));
                chars.push(' '.repeat(ex.end - ex.start));
                cursor = ex.end;
            }
            chars.push(raw.slice(cursor));
            masked = chars.join('');
        }

        const rawExtracted = [];
        for (const tag of extractTags) {
            const esc = escapeRegex(tag);
            for (const s of findPairedSpans(masked, `<${esc}(?=[\\s>])[^>]*>`, `<\\/${esc}>`, 'gi')) {
                rawExtracted.push({ start: s.innerStart, end: s.innerEnd });
            }
        }
        const extracted = mergeSpans(rawExtracted);
        return subtractSpans(extracted, excluded);
    }

    return subtractSpans([{ start: 0, end: raw.length }], excluded);
}

function reassembleSpans(raw, segments, segTexts) {
    if (!Array.isArray(segments) || segments.length === 0) return raw;
    let out = '';
    let cursor = 0;
    for (let i = 0; i < segments.length; i++) {
        const seg = segments[i];
        out += raw.slice(cursor, seg.start);
        out += segTexts[i];
        cursor = seg.end;
    }
    out += raw.slice(cursor);
    return out;
}

function resolveInjectTagConfig(rule, settings) {
    return (rule?.injectTag || '').trim()
        || (settings?.repeatInjectTag || '').trim()
        || (rule?.tag || '').trim()
        || (settings?.repeatTag || 'repeat').trim()
        || 'repeat';
}

function collectRecentAiEntries(chat, maxRounds, settings) {
    if (!Array.isArray(chat) || chat.length === 0 || maxRounds <= 0) {
        return [];
    }

    const aiEntries = [];
    for (let i = chat.length - 1; i >= 0; i--) {
        const msg = chat[i];
        if (!msg || msg.is_user || msg.is_system) continue;
        if (typeof msg.mes !== 'string' || !msg.mes.trim()) continue;
        aiEntries.push({ chatIndex: i, raw: msg.mes });
        if (aiEntries.length >= maxRounds) break;
    }
    if (aiEntries.length === 0) {
        return [];
    }
    aiEntries.reverse();

    for (const entry of aiEntries) {
        entry.segments = getProcessableSpans(entry.raw, settings);
        entry.segTexts = entry.segments.map((s) => entry.raw.slice(s.start, s.end));
        // 冻结规则执行前的干净文本做频次统计，避免前一条规则插入的标签影响后一条规则计数
        entry.cleanText = entry.segTexts.join('\n');
        entry.dirty = false;
    }

    return aiEntries;
}

/**
 * Dynamically count repeat rules over recent AI turns and wrap matching tokens
 * inside prompt-only shallow copies on the outgoing chat array.
 */
function injectRepeatTagsForMainApi(chat, settings) {
    if (!Array.isArray(chat) || chat.length === 0 || !Array.isArray(settings?.repeatRules)) {
        return { modifiedMessages: 0, matchedRules: 0 };
    }

    const activeRules = settings.repeatRules.filter(
        (r) => r && (r.find ?? '').trim() && Array.isArray(r.injectTiers) && r.injectTiers.length > 0,
    );
    if (activeRules.length === 0) {
        return { modifiedMessages: 0, matchedRules: 0 };
    }

    let maxInjectRounds = 1;
    for (const rule of activeRules) {
        for (const tier of rule.injectTiers) {
            const r = sanitizePositiveInt(tier?.rounds, 1);
            if (r > maxInjectRounds) maxInjectRounds = r;
        }
    }

    const aiEntries = collectRecentAiEntries(chat, maxInjectRounds, settings);
    if (aiEntries.length === 0) {
        return { modifiedMessages: 0, matchedRules: 0 };
    }

    const allUsedTags = new Set();
    let matchedRules = 0;

    for (const rule of activeRules) {
        const findStr = (rule.find ?? '').trim();
        let re;
        try {
            re = parseRegexPattern(findStr);
        } catch (e) {
            console.warn(`${LOG} 主 API 注入正则解析失败 [${findStr}]:`, e);
            continue;
        }
        if (!re) continue;

        let flags = re.flags;
        if (!flags.includes('g')) flags += 'g';
        const runRe = new RegExp(re.source, flags);

        const replaceTpl = buildReplaceTemplate(resolveInjectTagConfig(rule, settings), 'repeat');
        const cleanTag = extractTagName(replaceTpl) || 'repeat';
        if (cleanTag) allUsedTags.add(cleanTag);

        const mode = rule.mode === 'merged' ? 'merged' : 'individual';

        if (mode === 'merged') {
            let maxMatchedRounds = 0;
            for (const tier of rule.injectTiers) {
                const minCount = sanitizePositiveInt(tier?.minCount, 2);
                const rounds = sanitizePositiveInt(tier?.rounds, 1);
                const scopeText = aiEntries.slice(-rounds).map((e) => e.cleanText).join('\n');
                const matches = scopeText.match(runRe) || [];
                if (matches.length >= minCount && rounds > maxMatchedRounds) {
                    maxMatchedRounds = rounds;
                }
            }

            if (maxMatchedRounds > 0) {
                matchedRules++;
                const targetEntries = aiEntries.slice(-maxMatchedRounds);
                for (const entry of targetEntries) {
                    for (let k = 0; k < entry.segTexts.length; k++) {
                        try {
                            const updated = replaceSafely(entry.segTexts[k], runRe, replaceTpl, cleanTag);
                            if (updated !== entry.segTexts[k]) {
                                entry.segTexts[k] = updated;
                                entry.dirty = true;
                            }
                        } catch (e) {
                            console.warn(`${LOG} 主 API 注入合并打标失败 [${findStr}]:`, e);
                        }
                    }
                }
            }
        } else {
            const wordMaxRounds = new Map();
            for (const tier of rule.injectTiers) {
                const minCount = sanitizePositiveInt(tier?.minCount, 2);
                const rounds = sanitizePositiveInt(tier?.rounds, 1);
                const scopeText = aiEntries.slice(-rounds).map((e) => e.cleanText).join('\n');
                const matches = scopeText.match(runRe) || [];
                const countMap = new Map();
                for (const m of matches) {
                    countMap.set(m, (countMap.get(m) || 0) + 1);
                }
                for (const [w, count] of countMap.entries()) {
                    if (count >= minCount && rounds > (wordMaxRounds.get(w) || 0)) {
                        wordMaxRounds.set(w, rounds);
                    }
                }
            }

            if (wordMaxRounds.size > 0) {
                matchedRules++;
                const overallMax = Math.max(...wordMaxRounds.values());
                const limit = Math.min(overallMax, aiEntries.length);
                for (let offset = 1; offset <= limit; offset++) {
                    const entry = aiEntries[aiEntries.length - offset];
                    for (let k = 0; k < entry.segTexts.length; k++) {
                        try {
                            const updated = replaceSafely(
                                entry.segTexts[k],
                                runRe,
                                replaceTpl,
                                cleanTag,
                                (match) => (wordMaxRounds.get(match) || 0) >= offset,
                            );
                            if (updated !== entry.segTexts[k]) {
                                entry.segTexts[k] = updated;
                                entry.dirty = true;
                            }
                        } catch (e) {
                            console.warn(`${LOG} 主 API 注入独立打标失败 [${findStr}]:`, e);
                        }
                    }
                }
            }
        }
    }

    let modifiedMessages = 0;
    for (const entry of aiEntries) {
        if (!entry.dirty) continue;
        for (let k = 0; k < entry.segTexts.length; k++) {
            for (const t of allUsedTags) {
                entry.segTexts[k] = collapseIdenticalTags(entry.segTexts[k], t);
            }
        }
        const newMes = reassembleSpans(entry.raw, entry.segments, entry.segTexts);
        if (newMes !== entry.raw) {
            chat[entry.chatIndex] = { ...chat[entry.chatIndex], mes: newMes };
            modifiedMessages++;
        }
    }

    return { modifiedMessages, matchedRules };
}

let activeGenMacroSnapshot = { active: false, value: '' };

function clearActiveGenMacroSnapshot() {
    activeGenMacroSnapshot = { active: false, value: '' };
}

function collectMatchedClichesForCache(aiEntries, settings) {
    const rawRounds = Number(settings?.repeatInjectCacheRegexRounds);
    const regexRounds = Number.isInteger(rawRounds) && rawRounds >= 0 ? Math.min(rawRounds, 20) : 2;
    if (
        regexRounds <= 0
        || !Array.isArray(aiEntries)
        || aiEntries.length === 0
        || !Array.isArray(settings?.regexRules)
        || settings.regexRules.length === 0
    ) {
        return [];
    }

    const targetEntries = aiEntries.slice(-regexRounds);
    const matchedSet = new Set();

    for (const rule of settings.regexRules) {
        const findStr = (rule?.find ?? '').trim();
        if (!findStr) continue;

        let re;
        try {
            re = parseRegexPattern(findStr);
        } catch (e) {
            console.warn(`${LOG} 缓存模式八股正则解析失败 [${findStr}]:`, e);
            continue;
        }
        if (!re) continue;

        let flags = re.flags;
        if (!flags.includes('g')) flags += 'g';
        const runRe = new RegExp(re.source, flags);

        const replaceStr = String(rule?.replace ?? '');
        const preferGroup1 = replaceStr.includes('$1') && !replaceStr.includes('$2');

        for (const entry of targetEntries) {
            for (const segText of entry.segTexts) {
                runRe.lastIndex = 0;
                let m;
                while ((m = runRe.exec(segText)) !== null) {
                    if (m[0].length === 0) {
                        runRe.lastIndex++;
                        continue;
                    }
                    const val = (preferGroup1 && typeof m[1] === 'string') ? m[1] : m[0];
                    const cleaned = val.trim();
                    if (cleaned) matchedSet.add(cleaned);
                }
            }
        }
    }

    return Array.from(matchedSet);
}

function collectMatchedRepeatsForCache(aiEntries, settings) {
    if (!Array.isArray(aiEntries) || aiEntries.length === 0 || !Array.isArray(settings?.repeatRules)) {
        return [];
    }

    const activeRules = settings.repeatRules.filter(
        (r) => r && (r.find ?? '').trim() && Array.isArray(r.injectTiers) && r.injectTiers.length > 0,
    );
    if (activeRules.length === 0) {
        return [];
    }

    const items = [];
    const seen = new Set();
    const pushItem = (token) => {
        const cleaned = typeof token === 'string' ? token.trim() : '';
        if (!cleaned || seen.has(cleaned)) return;
        seen.add(cleaned);
        items.push(cleaned);
    };

    for (const rule of activeRules) {
        const findStr = (rule.find ?? '').trim();
        let re;
        try {
            re = parseRegexPattern(findStr);
        } catch (e) {
            console.warn(`${LOG} 缓存模式重复词正则解析失败 [${findStr}]:`, e);
            continue;
        }
        if (!re) continue;

        let flags = re.flags;
        if (!flags.includes('g')) flags += 'g';
        const runRe = new RegExp(re.source, flags);
        const mode = rule.mode === 'merged' ? 'merged' : 'individual';

        if (mode === 'merged') {
            let maxMatchedRounds = 0;
            for (const tier of rule.injectTiers) {
                const minCount = sanitizePositiveInt(tier?.minCount, 2);
                const rounds = sanitizePositiveInt(tier?.rounds, 1);
                const scopeText = aiEntries.slice(-rounds).map((e) => e.cleanText).join('\n');
                const matches = scopeText.match(runRe) || [];
                if (matches.length >= minCount && rounds > maxMatchedRounds) {
                    maxMatchedRounds = rounds;
                }
            }

            if (maxMatchedRounds > 0) {
                const groupSet = new Set();
                const targetEntries = aiEntries.slice(-maxMatchedRounds);
                for (const entry of targetEntries) {
                    for (const segText of entry.segTexts) {
                        runRe.lastIndex = 0;
                        let m;
                        while ((m = runRe.exec(segText)) !== null) {
                            if (m[0].length === 0) {
                                runRe.lastIndex++;
                                continue;
                            }
                            if (m[0].includes('<') || m[0].includes('>')) continue;
                            const cleaned = m[0].trim();
                            if (cleaned) groupSet.add(cleaned);
                        }
                    }
                }
                const unique = Array.from(groupSet);
                if (unique.length === 1) {
                    pushItem(unique[0]);
                } else if (unique.length >= 2) {
                    pushItem(`同类重复（${unique.join('/')}）`);
                }
            }
        } else {
            const wordMaxRounds = new Map();
            for (const tier of rule.injectTiers) {
                const minCount = sanitizePositiveInt(tier?.minCount, 2);
                const rounds = sanitizePositiveInt(tier?.rounds, 1);
                const scopeText = aiEntries.slice(-rounds).map((e) => e.cleanText).join('\n');
                const matches = scopeText.match(runRe) || [];
                const countMap = new Map();
                for (const m of matches) {
                    countMap.set(m, (countMap.get(m) || 0) + 1);
                }
                for (const [w, count] of countMap.entries()) {
                    if (w.includes('<') || w.includes('>')) continue;
                    if (count >= minCount && rounds > (wordMaxRounds.get(w) || 0)) {
                        wordMaxRounds.set(w, rounds);
                    }
                }
            }

            for (const w of wordMaxRounds.keys()) {
                pushItem(w);
            }
        }
    }

    return items;
}

function renderDeclicheCacheTemplate(template, matchedCliches, matchedRepeats) {
    const clichesText = Array.isArray(matchedCliches) && matchedCliches.length > 0 ? matchedCliches.join('、') : '';
    const repeatsText = Array.isArray(matchedRepeats) && matchedRepeats.length > 0 ? matchedRepeats.join('、') : '';
    if (!clichesText && !repeatsText) return '';

    const rawTpl = typeof template === 'string' ? template : DEFAULT_CACHE_TEMPLATE;
    if (!rawTpl.trim()) return '';

    const usesCliches = rawTpl.includes('{{匹配的八股}}');
    const usesRepeats = rawTpl.includes('{{匹配的重复词}}');
    if (usesCliches || usesRepeats) {
        const hasVisibleMatch = (usesCliches && Boolean(clichesText)) || (usesRepeats && Boolean(repeatsText));
        if (!hasVisibleMatch) return '';
    }

    const lines = rawTpl.replace(/\r\n/g, '\n').split('\n');
    const keptLines = [];
    for (const line of lines) {
        const hasClichesPh = line.includes('{{匹配的八股}}');
        const hasRepeatsPh = line.includes('{{匹配的重复词}}');
        if (hasClichesPh || hasRepeatsPh) {
            const lineHasValue = (hasClichesPh && Boolean(clichesText)) || (hasRepeatsPh && Boolean(repeatsText));
            if (!lineHasValue) {
                continue;
            }
        }
        const replaced = line
            .replace(/\{\{匹配的八股\}\}/g, () => clichesText)
            .replace(/\{\{匹配的重复词\}\}/g, () => repeatsText);
        keptLines.push(replaced);
    }

    const joined = keptLines.join('\n').replace(/^\n+|\n+$/g, '');
    return joined.trim() ? joined : '';
}

function buildDeclicheWordsMacroContent(chat, settings) {
    const rawRounds = Number(settings?.repeatInjectCacheRegexRounds);
    const regexRounds = Number.isInteger(rawRounds) && rawRounds >= 0 ? Math.min(rawRounds, 20) : 2;

    let maxInjectRounds = 0;
    if (Array.isArray(settings?.repeatRules)) {
        for (const rule of settings.repeatRules) {
            if (!rule || !(rule.find ?? '').trim() || !Array.isArray(rule.injectTiers) || rule.injectTiers.length === 0) {
                continue;
            }
            for (const tier of rule.injectTiers) {
                const r = sanitizePositiveInt(tier?.rounds, 1);
                if (r > maxInjectRounds) maxInjectRounds = r;
            }
        }
    }

    const neededRounds = Math.max(regexRounds, maxInjectRounds);
    if (neededRounds <= 0) {
        return { text: '', cliches: [], repeats: [] };
    }

    const aiEntries = collectRecentAiEntries(chat, neededRounds, settings);
    if (aiEntries.length === 0) {
        return { text: '', cliches: [], repeats: [] };
    }

    const cliches = collectMatchedClichesForCache(aiEntries, settings);
    const repeats = collectMatchedRepeatsForCache(aiEntries, settings);
    const text = renderDeclicheCacheTemplate(settings?.repeatInjectCacheTemplate, cliches, repeats);
    return { text, cliches, repeats };
}

function resolveDeclicheWordsMacro() {
    const settings = getSettings();
    if (!settings.enabled || !settings.repeatInjectEnabled || !settings.repeatInjectCacheMode) {
        return '';
    }
    if (activeGenMacroSnapshot.active) {
        return activeGenMacroSnapshot.value;
    }
    return buildDeclicheWordsMacroContent(getContext()?.chat, settings).text;
}

function registerDeclicheWordsMacro() {
    const context = getContext();
    const desc = '去八股：缓存优化模式下输出近期命中八股与重复词';
    if (context?.macros && typeof context.macros.register === 'function') {
        context.macros.register('decliche_words', {
            category: context.macros.category?.MISC ?? 'misc',
            description: desc,
            returns: 'Formatted cliché and repeated word reminders for prompt-cache optimization.',
            handler: () => resolveDeclicheWordsMacro(),
        });
    }
    if (typeof context?.registerMacro === 'function' && !context?.powerUserSettings?.experimental_macro_engine) {
        context.registerMacro('decliche_words', () => resolveDeclicheWordsMacro(), desc);
    }
}

/**
 * 获取缓存优化模式扫描用的原始聊天记录（未经 promptOnly 正则裁剪）。
 * SillyTavern 会在 runGenerationInterceptors 之前先对 coreChat 执行 promptOnly 正则，
 * 若用户配置了"不发送中文"等正则隐藏 <zh>，直接扫描 coreChat 会导致译文八股检测为空。
 * 缓存优化模式本身不修改发往主 API 的 coreChat，直接读原始 chat 即可与预览结果保持一致。
 */
function getRawChatForCacheMode(fallbackChat, type) {
    const liveChat = getContext()?.chat;
    if (!Array.isArray(liveChat) || liveChat.length === 0) {
        return fallbackChat;
    }
    const rawChat = liveChat.filter((x) => x && !x.is_system);
    if (type === 'swipe' && rawChat.length > 0) {
        rawChat.pop();
    }
    return rawChat;
}

/**
 * SillyTavern generation interceptor entry point declared in manifest.json.
 */
async function declicheGenerateInterceptor(chat, _contextSize, _abort, type) {
    if (type === 'quiet' || type === 'impersonate') return;
    clearActiveGenMacroSnapshot();

    const settings = getSettings();
    if (!settings.enabled || !settings.repeatInjectEnabled) return;

    if (settings.repeatInjectCacheMode) {
        const scanChat = getRawChatForCacheMode(chat, type);
        const computed = buildDeclicheWordsMacroContent(scanChat, settings);
        activeGenMacroSnapshot = { active: true, value: computed.text };
        if (computed.text) {
            console.log(`${LOG} 缓存优化模式已更新 {{decliche_words}}：八股 ${computed.cliches.length} 项，重复词 ${computed.repeats.length} 项。`);
        } else {
            console.debug(`${LOG} 缓存优化模式本次未命中八股或重复词，{{decliche_words}} 置空。`);
        }
        return;
    }

    const stats = injectRepeatTagsForMainApi(chat, settings);
    if (stats.modifiedMessages > 0) {
        console.log(`${LOG} 主 API 注入已触发：命中 ${stats.matchedRules} 条规则，临时标记 ${stats.modifiedMessages} 条历史 AI 回复。`);
    }
}

globalThis.declicheGenerateInterceptor = declicheGenerateInterceptor;

// ===========================================================================
// 去八股调用
// ===========================================================================

// 正在处理中的消息 ID 集合。去八股调用耗时十几秒，而 CHARACTER_MESSAGE_RENDERED
// 在一次流式生成里可能被触发不止一次（流式收尾 + 二次渲染等），导致自动模式对同一条
// 消息并发触发两次（两次都基于未修改的原文，input 完全相同）。用此锁挡住重复进入。
const inFlight = new Set();

async function declicheMessage(messageId) {
    // 并发去重：同一条消息正在处理时，后续触发直接跳过。
    if (inFlight.has(messageId)) {
        console.debug(`${LOG} 消息 #${messageId} 正在去八股中，跳过重复触发。`);
        return false;
    }
    inFlight.add(messageId);
    try {
        return await declicheMessageInner(messageId);
    } finally {
        inFlight.delete(messageId);
    }
}

async function declicheMessageInner(messageId) {
    const settings = getSettings();
    const context = getContext();
    const chat = context.chat;
    const message = chat?.[messageId];

    if (!message) {
        toastr.error(`未找到消息 ID: ${messageId}`, LOG);
        return false;
    }
    if (message.is_user || message.is_system) return false;

    const initialText = message.mes ?? '';
    if (!initialText.trim()) return false;

    if (!settings.profileId) {
        toastr.error('未选择连接配置，请在扩展设置中选择一个 Connection Profile。', LOG);
        return false;
    }

    const maxRetries = Number.isInteger(Number(settings.maxRetries)) && Number(settings.maxRetries) > 0
        ? Math.min(Number(settings.maxRetries), 10)
        : 0;

    // 计算前文 AI 历史回复所需的最大轮数（取 {{prev_mes}} 与各条高频词规则所设轮数的最大值，0 为关闭）
    const prevMesRounds = Number.isInteger(Number(settings.prevMesRounds)) && Number(settings.prevMesRounds) > 0
        ? Number(settings.prevMesRounds)
        : 0;

    const maxRepeatRounds = getMaxRepeatRounds(settings);

    const neededRounds = Math.max(prevMesRounds, maxRepeatRounds);
    const allPrevTexts = neededRounds > 0 ? getPreviousAiMessages(chat, messageId, neededRounds, settings) : [];

    // {{prev_mes}} 按其自身设定的轮数精确截取最近 prevMesRounds 轮
    const prevMesTexts = prevMesRounds > 0 ? allPrevTexts.slice(-prevMesRounds) : [];
    const prevMesText = prevMesTexts.join('\n\n');

    let totalApplied = 0;
    let totalFailed = 0;
    let retriesRun = 0;
    let qualityPassed = false;

    const totalAllowedPasses = 1 + maxRetries;

    for (let pass = 0; pass < totalAllowedPasses; pass++) {
        const isRetry = pass > 0;
        const currentText = message.mes ?? '';
        if (!currentText.trim()) break;

        const roundLabel = isRetry
            ? `第 ${pass}/${maxRetries} 轮重试`
            : `初始轮`;

        console.log(`${LOG} 消息 #${messageId} 开始去八股 (${roundLabel})...`);

        // 依据提取/排除设置与前文历史（各规则依自身 rounds 截取），得到喂给模型的正文（替换仍作用于完整原文）
        const textForModel = buildTextForModel(currentText, settings, allPrevTexts);
        if (!textForModel.trim()) {
            if (!isRetry) {
                toastr.info('按当前提取/排除设置，没有可处理的正文。', LOG);
            }
            break;
        }

        // 组装消息链，替换 {{mes}} 与 {{prev_mes}} 占位符
        const messages = settings.prompts
            .filter((p) => p && typeof p.content === 'string')
            .map((p) => ({
                role: p.role || 'user',
                content: p.content
                    .replace(/\{\{mes\}\}/g, textForModel)
                    .replace(/\{\{prev_mes\}\}/g, prevMesText),
            }));

        if (messages.length === 0) {
            toastr.error('提示词为空，请在设计器中至少添加一条消息。', LOG);
            return false;
        }

        const overridePayload = {};
        if (Number.isFinite(settings.temperature)) overridePayload.temperature = settings.temperature;
        if (Number.isFinite(settings.topP)) overridePayload.top_p = settings.topP;
        if (settings.model && settings.model.trim()) overridePayload.model = settings.model.trim();
        if (settings.promptPostProcessing && settings.promptPostProcessing !== 'default') {
            overridePayload.custom_prompt_post_processing = settings.promptPostProcessing === 'none' ? '' : settings.promptPostProcessing;
        }
        if (settings.reasoningEffort && settings.reasoningEffort !== 'default') {
            overridePayload.reasoning_effort = settings.reasoningEffort;
        }

        let response;
        let reasoning = '';
        try {
            const result = await ConnectionManagerRequestService.sendRequest(
                settings.profileId,
                messages,
                settings.maxTokens,
                { stream: false, extractData: true },
                overridePayload,
            );
            response = typeof result === 'string' ? result : result?.content;
            reasoning = (result && typeof result === 'object') ? (result.reasoning || '') : '';
        } catch (error) {
            console.error(`${LOG} 消息 #${messageId} (${roundLabel}) 调用失败:`, error);
            if (!isRetry) {
                toastr.error(`去八股调用失败: ${error.message}`, LOG);
                return false;
            } else {
                toastr.warning(`循环优化第 ${pass} 轮调用失败: ${error.message}，已保留前序优化结果。`, LOG);
                break;
            }
        }

        if (!response) {
            if (!isRetry) toastr.warning('去八股调用未返回内容。', LOG);
            break;
        }

        const blocks = parseEditBlocks(response);
        const think = extractThink(response);
        console.groupCollapsed(`${LOG} 消息 #${messageId} 去八股结果 (${roundLabel})`);
        // 思维链：优先用正文 <think> 内容（不依赖后端是否回传 reasoning_content），
        // 同时若后端确有 reasoning 字段也一并打印。
        if (think) console.log('%c思维链 <think>:', 'color:#888', `\n${think}`);
        if (reasoning) console.log('%c思维链 (reasoning):', 'color:#888', `\n${reasoning}`);
        console.log('原始回复:', response);
        console.log('解析出的编辑块:', blocks);

        if (blocks.length === 0) {
            console.groupEnd();
            if (!isRetry) {
                toastr.info('未发现明显八股，无需修改。', LOG);
                return false;
            } else {
                console.log(`${LOG} 消息 #${messageId} 本轮模型未输出修改指令，终止循环优化。`);
                qualityPassed = true;
                break;
            }
        }

        const { result, applied, failed, details } = applyEditBlocks(currentText, blocks, settings);
        console.log('应用详情:', details);
        console.log(`应用 ${applied} 处，失败 ${failed} 处`);
        console.groupEnd();

        if (applied === 0) {
            if (!isRetry) {
                toastr.warning(`解析到 ${blocks.length} 处修改，但都无法精确匹配原文，已跳过。`, LOG);
                return false;
            } else {
                console.log(`${LOG} 消息 #${messageId} 本轮修改无法匹配原文，终止循环优化。`);
                break;
            }
        }

        if (result === currentText) {
            console.log(`${LOG} 消息 #${messageId} 正文无实质变化，终止循环优化。`);
            break;
        }

        totalApplied += applied;
        totalFailed += failed;
        if (isRetry) retriesRun = pass;

        commitMessageText(messageId, message, result);
        await saveChatConditional();

        // 检查是否开启了循环优化
        if (maxRetries > 0 && pass < totalAllowedPasses - 1) {
            const smartCheck = checkSmartTrigger(messageId, settings, chat);
            if (smartCheck.syntaxError) {
                console.warn(`${LOG} 智能条件语法异常，终止后续重试循环。`);
                break;
            }
            if (!smartCheck.shouldTrigger) {
                console.log(`${LOG} 消息 #${messageId} 经优化后质量达标: ${smartCheck.reason}，退出循环优化。`);
                qualityPassed = true;
                break;
            } else {
                console.log(`${LOG} 消息 #${messageId} 优化后仍符合条件: ${smartCheck.reason}，继续第 ${pass + 1} 轮重试...`);
            }
        } else if (maxRetries > 0 && pass === totalAllowedPasses - 1) {
            const smartCheck = checkSmartTrigger(messageId, settings, chat);
            qualityPassed = !smartCheck.shouldTrigger;
        }
    }

    if (totalApplied === 0) return false;

    const failMsg = totalFailed > 0 ? `（${totalFailed} 处未匹配已跳过）` : '';
    if (retriesRun > 0) {
        if (qualityPassed) {
            toastr.success(`循环优化完成 (重试 ${retriesRun} 轮)：共去除 ${totalApplied} 处八股${failMsg}，质量已达标。`, LOG);
        } else {
            toastr.info(`循环优化达上限 (已重试 ${retriesRun} 轮)：共去除 ${totalApplied} 处八股${failMsg}，仍有部分残留。`, LOG);
        }
    } else {
        toastr.success(`已去除 ${totalApplied} 处八股${failMsg}`, LOG);
    }
    return true;
}

// ===========================================================================
// 自动翻译调用与插入引擎（独立于去八股，支持锚点插入与暂存重插）
// ===========================================================================

// 锚点缺失时暂存翻译结果：messageId -> { translatedBody, anchor, position, wrapTag, pendingAutoDecliche, timestamp }
const pendingTranslations = new Map();

function normalizeWrapTagName(raw) {
    if (!raw || typeof raw !== 'string') return '';
    return raw.trim().replace(/^<\/?/, '').replace(/\/?>$/, '').trim();
}

function commitMessageText(messageId, message, newText) {
    message.mes = newText;
    if (Array.isArray(message.swipes) && Number.isInteger(message.swipe_id)
        && message.swipe_id >= 0 && message.swipe_id < message.swipes.length) {
        message.swipes[message.swipe_id] = newText;
    }
    updateMessageBlock(messageId, message);
    const block = document.querySelector(`#chat .mes[mesid="${messageId}"]`);
    if (block) addButtonToMessage(block);
}

function buildTranslateSourceSettings(settings) {
    const wrapTag = normalizeWrapTagName(settings.translateWrapTag);
    const rawExclude = settings.translateExcludeEnabled ? parseTagList(settings.translateExcludeTags) : [];
    const excludeSet = new Set(rawExclude.map((t) => t.toLowerCase()));
    const excludeList = [...rawExclude];
    // 重译时自动排除译文包裹标签自身，避免把旧译文混入待翻译原文
    if (wrapTag && !excludeSet.has(wrapTag.toLowerCase())) {
        excludeList.push(wrapTag);
    }
    return {
        extractEnabled: Boolean(settings.translateExtractEnabled),
        extractTags: settings.translateExtractTags || '',
        excludeEnabled: excludeList.length > 0,
        excludeTags: excludeList.join(', '),
        purgeEnabled: Boolean(settings.translatePurgeEnabled),
        purgeRules: Array.isArray(settings.translatePurgeRules) ? settings.translatePurgeRules : [],
        regexEnabled: false,
        regexRules: [],
        repeatEnabled: false,
        repeatRules: [],
    };
}

function extractTextForTranslate(rawText, settings) {
    if (!rawText || typeof rawText !== 'string') return '';
    const srcSettings = buildTranslateSourceSettings(settings);
    return buildTextForModel(rawText, srcSettings, [], true).trim();
}

function getPreviousTranslatedMessages(chat, currentMessageId, rounds, settings) {
    if (!Array.isArray(chat) || currentMessageId <= 0 || rounds <= 0) return [];
    const wrapTag = normalizeWrapTagName(settings.translateWrapTag);
    const prevTexts = [];
    for (let i = currentMessageId - 1; i >= 0; i--) {
        const msg = chat[i];
        if (!msg || msg.is_user || msg.is_system || typeof msg.mes !== 'string' || !msg.mes.trim()) continue;
        let snippet = '';
        // 优先提取前文已插入的译文标签（如 <zh>...</zh>），对齐人名、称呼与中文语气
        if (wrapTag) {
            const esc = escapeRegex(wrapTag);
            const spans = findPairedSpans(msg.mes, `<${esc}(?=[\\s>])[^>]*>`, `<\\/${esc}>`, 'gi');
            if (spans.length > 0) {
                snippet = spans.map((s) => msg.mes.slice(s.innerStart, s.innerEnd).trim()).filter(Boolean).join('\n\n');
            }
        }
        // 前文尚无译文块时回退提取原文
        if (!snippet) {
            snippet = extractTextForTranslate(msg.mes, settings);
        }
        if (snippet) {
            prevTexts.unshift(snippet);
            if (prevTexts.length >= rounds) break;
        }
    }
    return prevTexts;
}

function buildDeclicheWordsForTranslate(chat, currentMessageId, settings) {
    if (!Array.isArray(chat) || currentMessageId <= 0) return '';
    const historySlice = chat.slice(0, currentMessageId);
    const wrapTag = normalizeWrapTagName(settings.translateWrapTag);
    // 若去八股未显式开提取模式，且翻译配置了译文包裹标签，则自动限定扫描历史译文块（如 <zh>）
    const effectiveSettings = (!settings.extractEnabled && wrapTag)
        ? { ...settings, extractEnabled: true, extractTags: wrapTag }
        : settings;
    return buildDeclicheWordsMacroContent(historySlice, effectiveSettings).text;
}

function stripThinkingBlocks(raw, extraTags = '') {
    if (!raw || typeof raw !== 'string') return '';
    const spans = collectStripTagSpans(raw, extraTags);
    if (spans.length === 0) return raw.replace(/\n{3,}/g, '\n\n').trim();
    let out = '';
    let last = 0;
    for (const s of spans) {
        out += raw.slice(last, s.start);
        last = s.end;
    }
    out += raw.slice(last);
    return out.replace(/\n{3,}/g, '\n\n').trim();
}

function cleanTranslationOutput(response, wrapTag, extraStripTags = '') {
    let text = stripThinkingBlocks(response, extraStripTags);
    if (!text) return '';
    const cleanTag = normalizeWrapTagName(wrapTag);
    if (cleanTag) {
        const esc = escapeRegex(cleanTag);
        const spans = findPairedSpans(text, `<${esc}(?=[\\s>])[^>]*>`, `<\\/${esc}>`, 'gi');
        if (spans.length > 0) {
            text = spans.map((s) => text.slice(s.innerStart, s.innerEnd).trim()).filter(Boolean).join('\n\n');
        }
    }
    return text.trim();
}

function formatTranslationBlock(translatedBody, wrapTag) {
    const cleanTag = normalizeWrapTagName(wrapTag);
    if (cleanTag) {
        return `<${cleanTag}>\n${translatedBody}\n</${cleanTag}>`;
    }
    return translatedBody;
}

function insertTranslationIntoMessage(originalText, translatedBody, settings) {
    const raw = typeof originalText === 'string' ? originalText : '';
    const wrapTag = normalizeWrapTagName(settings.translateWrapTag);
    const block = formatTranslationBlock(translatedBody, wrapTag);

    // 1) 重译覆盖：若已配置包裹标签且原文中已存在成对包裹块，则原地替换，避免重复插入
    if (wrapTag) {
        const esc = escapeRegex(wrapTag);
        const existing = findPairedSpans(raw, `<${esc}(?=[\\s>])[^>]*>`, `<\\/${esc}>`, 'gi');
        if (existing.length > 0) {
            const target = existing[existing.length - 1];
            const result = raw.slice(0, target.start) + block + raw.slice(target.end);
            return { ok: true, result, mode: 'replaced_existing', anchor: '' };
        }
    }

    const position = ['after', 'before', 'end'].includes(settings.translateInsertPosition)
        ? settings.translateInsertPosition
        : 'after';
    const anchor = String(settings.translateInsertAnchor ?? '');

    // 2) 追加到消息末尾
    if (position === 'end') {
        const sep = raw.endsWith('\n') ? '\n' : '\n\n';
        return { ok: true, result: `${raw}${sep}${block}`, mode: 'end', anchor: '' };
    }

    // 3) 按指定锚点插入（使用 lastIndexOf 定位正文结尾处真实锚点）
    if (!anchor) {
        return { ok: false, reason: 'empty_anchor', anchor: '' };
    }
    const idx = raw.lastIndexOf(anchor);
    if (idx === -1) {
        return { ok: false, reason: 'anchor_not_found', anchor };
    }

    if (position === 'before') {
        const prefix = raw.slice(0, idx);
        const suffix = raw.slice(idx);
        const leadSep = prefix && !prefix.endsWith('\n') ? '\n' : '';
        const trailSep = suffix && !suffix.startsWith('\n') ? '\n' : '';
        return { ok: true, result: `${prefix}${leadSep}${block}${trailSep}${suffix}`, mode: 'before', anchor };
    }

    // position === 'after'
    const insertAt = idx + anchor.length;
    const prefix = raw.slice(0, insertAt);
    const suffix = raw.slice(insertAt);
    const trailSep = suffix && !suffix.startsWith('\n') ? '\n' : '';
    return { ok: true, result: `${prefix}\n${block}${trailSep}${suffix}`, mode: 'after', anchor };
}

function resolveTranslateConnectionParams(settings) {
    const useOwnProfile = Boolean((settings.translateProfileId || '').trim());
    const profileId = useOwnProfile ? settings.translateProfileId.trim() : (settings.profileId || '').trim();
    // 若使用独立连接配置，模型留空则用该配置默认模型；若复用主连接配置，模型留空则复用主模型
    const model = (settings.translateModel || '').trim()
        || (useOwnProfile ? '' : (settings.model || '').trim());
    const promptPostProcessing = settings.translatePromptPostProcessing && settings.translatePromptPostProcessing !== 'inherit'
        ? settings.translatePromptPostProcessing
        : (settings.promptPostProcessing || 'default');
    const reasoningEffort = settings.translateReasoningEffort && settings.translateReasoningEffort !== 'inherit'
        ? settings.translateReasoningEffort
        : (settings.reasoningEffort || 'default');
    const parseOptNum = (raw, fallback) => {
        if (raw === '' || raw === null || raw === undefined) return fallback;
        const n = Number(raw);
        return Number.isFinite(n) ? n : fallback;
    };
    const parseOptInt = (raw, fallback) => {
        if (raw === '' || raw === null || raw === undefined) return fallback;
        const n = Number(raw);
        return Number.isInteger(n) && n > 0 ? n : fallback;
    };
    return {
        profileId,
        model,
        promptPostProcessing,
        reasoningEffort,
        temperature: parseOptNum(settings.translateTemperature, settings.temperature),
        topP: parseOptNum(settings.translateTopP, settings.topP),
        maxTokens: parseOptInt(settings.translateMaxTokens, settings.maxTokens),
    };
}

function setMessageButtonSpinning(messageId, btnClass, normalIconClass, isBusy) {
    const btn = document.querySelector(`#chat .mes[mesid="${messageId}"] .${btnClass}`);
    if (!btn) return;
    if (isBusy) {
        btn.classList.add('decliche_busy', 'fa-spin');
        btn.classList.replace(normalIconClass, 'fa-spinner');
    } else {
        btn.classList.remove('decliche_busy', 'fa-spin');
        btn.classList.replace('fa-spinner', normalIconClass);
    }
}

async function translateMessage(messageId, options = {}) {
    if (inFlight.has(messageId)) {
        console.debug(`${LOG} 消息 #${messageId} 正在处理中，跳过重复翻译触发。`);
        return { status: 'busy' };
    }
    inFlight.add(messageId);
    setMessageButtonSpinning(messageId, TRANSLATE_BUTTON_CLASS, 'fa-language', true);
    try {
        return await translateMessageInner(messageId, options);
    } finally {
        inFlight.delete(messageId);
        setMessageButtonSpinning(messageId, TRANSLATE_BUTTON_CLASS, 'fa-language', false);
    }
}

async function translateMessageInner(messageId, options = {}) {
    const settings = getSettings();
    const context = getContext();
    const chat = context.chat;
    const message = chat?.[messageId];

    if (!message) {
        toastr.error(`未找到消息 ID: ${messageId}`, LOG);
        return { status: 'error' };
    }
    if (message.is_user || message.is_system) return { status: 'skipped' };

    const rawText = message.mes ?? '';
    if (!rawText.trim()) return { status: 'skipped' };

    const conn = resolveTranslateConnectionParams(settings);
    if (!conn.profileId) {
        toastr.error('自动翻译未选择连接配置，且主连接配置为空，请先在设置中选择 Connection Profile。', LOG);
        return { status: 'error' };
    }

    const sourceText = extractTextForTranslate(rawText, settings);
    if (!sourceText) {
        toastr.info('按当前翻译提取/排除设置，未提取到可翻译正文。', LOG);
        return { status: 'skipped' };
    }

    const prevRounds = Number.isInteger(Number(settings.translatePrevMesRounds)) && Number(settings.translatePrevMesRounds) > 0
        ? Number(settings.translatePrevMesRounds)
        : 0;
    const prevTexts = prevRounds > 0 ? getPreviousTranslatedMessages(chat, messageId, prevRounds, settings) : [];
    const prevMesText = prevTexts.length > 0 ? prevTexts.join('\n\n') : '（无）';

    const needsDeclicheWords = Array.isArray(settings.translatePrompts)
        && settings.translatePrompts.some((p) => /\{\{decliche_words\}\}/.test(p?.content || ''));
    const declicheWordsText = needsDeclicheWords ? buildDeclicheWordsForTranslate(chat, messageId, settings) : '';

    const messages = (settings.translatePrompts || [])
        .filter((p) => p && typeof p.content === 'string')
        .map((p) => {
            let content = p.content
                .replace(/\{\{mes\}\}/g, () => sourceText)
                .replace(/\{\{prev_mes\}\}/g, () => prevMesText)
                .replace(/\{\{decliche_words\}\}/g, () => declicheWordsText);
            content = content.replace(/\n{3,}/g, '\n\n').trim();
            return {
                role: p.role || 'user',
                content,
            };
        })
        .filter((p) => p.content.length > 0);

    if (messages.length === 0) {
        toastr.error('自动翻译提示词为空，请在自动翻译面板的提示词设计器中至少添加一条消息。', LOG);
        return { status: 'error' };
    }

    const overridePayload = {};
    if (Number.isFinite(conn.temperature)) overridePayload.temperature = conn.temperature;
    if (Number.isFinite(conn.topP)) overridePayload.top_p = conn.topP;
    if (conn.model) overridePayload.model = conn.model;
    if (conn.promptPostProcessing && conn.promptPostProcessing !== 'default') {
        overridePayload.custom_prompt_post_processing = conn.promptPostProcessing === 'none' ? '' : conn.promptPostProcessing;
    }
    if (conn.reasoningEffort && conn.reasoningEffort !== 'default') {
        overridePayload.reasoning_effort = conn.reasoningEffort;
    }

    console.log(`${LOG} 消息 #${messageId} 开始自动翻译...`);

    let response;
    let reasoning = '';
    try {
        const result = await ConnectionManagerRequestService.sendRequest(
            conn.profileId,
            messages,
            conn.maxTokens,
            { stream: false, extractData: true },
            overridePayload,
        );
        response = typeof result === 'string' ? result : result?.content;
        reasoning = (result && typeof result === 'object') ? (result.reasoning || '') : '';
    } catch (error) {
        console.error(`${LOG} 消息 #${messageId} 自动翻译调用失败:`, error);
        toastr.error(`自动翻译失败: ${error.message}`, LOG);
        return { status: 'error' };
    }

    if (!response) {
        toastr.warning('自动翻译未返回内容。', LOG);
        return { status: 'error' };
    }

    const think = extractThink(response, settings.translateStripTags);
    const cleanedBody = cleanTranslationOutput(response, settings.translateWrapTag, settings.translateStripTags);

    console.groupCollapsed(`${LOG} 消息 #${messageId} 自动翻译结果`);
    if (think) console.log('%c思维链/剥离标签内容:', 'color:#888', `\n${think}`);
    if (reasoning) console.log('%c思维链 (reasoning):', 'color:#888', `\n${reasoning}`);
    console.log('提取待译原文长度:', sourceText.length, '译文长度:', cleanedBody.length);
    console.log('清洗后译文:', cleanedBody);
    console.groupEnd();

    if (!cleanedBody) {
        toastr.warning('自动翻译返回内容剥离思考后为空，已跳过插入。', LOG);
        return { status: 'error' };
    }

    // 读取最新消息内容再插入（避免翻译耗时期间用户手动编辑被覆盖）
    const latestText = message.mes ?? '';
    const insertRes = insertTranslationIntoMessage(latestText, cleanedBody, settings);

    if (!insertRes.ok) {
        pendingTranslations.set(messageId, {
            translatedBody: cleanedBody,
            anchor: insertRes.anchor || settings.translateInsertAnchor || '',
            position: settings.translateInsertPosition || 'after',
            wrapTag: settings.translateWrapTag || '',
            pendingAutoDecliche: Boolean(options.chainAutoDecliche),
            timestamp: Date.now(),
        });
        syncPendingReinsertButton(messageId);
        const anchorHint = insertRes.anchor
            ? `未找到插入锚点「${insertRes.anchor}」`
            : '未配置有效的插入锚点';
        toastr.warning(
            `${anchorHint}，已跳过插入并保留翻译结果。请手动补全标签后，点击消息栏的「重新插入译文」按钮直接写入（无需重跑模型）。`,
            LOG,
            { timeOut: 9000 },
        );
        return { status: 'pending_anchor' };
    }

    pendingTranslations.delete(messageId);
    commitMessageText(messageId, message, insertRes.result);
    await saveChatConditional();

    const modeTip = insertRes.mode === 'replaced_existing' ? '已更新译文' : '翻译完成并已插入';
    toastr.success(modeTip, LOG);
    return { status: 'inserted', mode: insertRes.mode };
}

async function reinsertPendingTranslation(messageId) {
    const cached = pendingTranslations.get(messageId);
    if (!cached) {
        toastr.info('当前消息没有待插入的暂存译文。', LOG);
        syncPendingReinsertButton(messageId);
        return false;
    }
    if (inFlight.has(messageId)) {
        toastr.info('该消息正在处理中，请稍候。', LOG);
        return false;
    }

    const settings = getSettings();
    const context = getContext();
    const message = context.chat?.[messageId];
    if (!message) {
        pendingTranslations.delete(messageId);
        syncPendingReinsertButton(messageId);
        return false;
    }

    const insertRes = insertTranslationIntoMessage(message.mes ?? '', cached.translatedBody, settings);
    if (!insertRes.ok) {
        const anchorHint = insertRes.anchor
            ? `仍未找到插入锚点「${insertRes.anchor}」`
            : '仍未配置有效的插入锚点';
        toastr.warning(`${anchorHint}，请确认已手动补全标签或调整插入设置后再试（译文仍已保留）。`, LOG);
        return false;
    }

    const shouldChainDecliche = Boolean(cached.pendingAutoDecliche && settings.enabled && settings.autoMode);
    pendingTranslations.delete(messageId);
    commitMessageText(messageId, message, insertRes.result);
    await saveChatConditional();
    syncPendingReinsertButton(messageId);
    toastr.success('已将暂存译文重新插入消息。', LOG);

    if (shouldChainDecliche) {
        await runAutoDeclicheCheck(messageId, settings, context.chat);
    }
    return true;
}

// ===========================================================================
// 消息按钮注入（放进始终可见的 .mes_buttons，而非折叠的 .extraMesButtons）
// ===========================================================================

const BUTTON_CLASS = 'decliche_mes_button';
const TRANSLATE_BUTTON_CLASS = 'decliche_translate_button';
const REINSERT_BUTTON_CLASS = 'decliche_reinsert_button';

function insertButtonBeforeHint(buttonsContainer, button) {
    const hint = buttonsContainer.querySelector('.extraMesButtonsHint');
    if (hint) {
        buttonsContainer.insertBefore(button, hint);
    } else {
        buttonsContainer.prepend(button);
    }
}

function syncPendingReinsertButton(messageId) {
    const messageBlock = document.querySelector(`#chat .mes[mesid="${messageId}"]`);
    if (!messageBlock) return;
    const buttonsContainer = messageBlock.querySelector('.mes_buttons');
    if (!buttonsContainer) return;

    const existing = messageBlock.querySelector(`.${REINSERT_BUTTON_CLASS}`);
    const pending = pendingTranslations.get(Number(messageId));
    if (!pending) {
        if (existing) existing.remove();
        return;
    }

    if (existing) {
        existing.title = `重新插入暂存译文（锚点：${pending.anchor || '未设置'}，无需重跑模型）`;
        return;
    }

    const btn = document.createElement('div');
    btn.className = `${REINSERT_BUTTON_CLASS} mes_button fa-solid fa-file-import interactable`;
    btn.title = `重新插入暂存译文（锚点：${pending.anchor || '未设置'}，无需重跑模型）`;
    btn.tabIndex = 0;
    insertButtonBeforeHint(buttonsContainer, btn);
}

function addButtonToMessage(messageBlock) {
    const settings = getSettings();
    if (!messageBlock) return;
    if (messageBlock.getAttribute('is_user') === 'true') return;
    if (messageBlock.getAttribute('is_system') === 'true') return;

    const buttonsContainer = messageBlock.querySelector('.mes_buttons');
    if (!buttonsContainer) return;

    const mesId = Number(messageBlock.getAttribute('mesid'));

    // 1) 去八股按钮
    const existingDecliche = messageBlock.querySelector(`.${BUTTON_CLASS}`);
    if (settings.enabled) {
        if (!existingDecliche) {
            const button = document.createElement('div');
            button.className = `${BUTTON_CLASS} mes_button fa-solid fa-broom interactable`;
            button.title = '去八股';
            button.tabIndex = 0;
            insertButtonBeforeHint(buttonsContainer, button);
        }
    } else if (existingDecliche) {
        existingDecliche.remove();
    }

    // 2) 翻译 / 重译按钮
    const existingTranslate = messageBlock.querySelector(`.${TRANSLATE_BUTTON_CLASS}`);
    if (settings.translateEnabled) {
        if (!existingTranslate) {
            const button = document.createElement('div');
            button.className = `${TRANSLATE_BUTTON_CLASS} mes_button fa-solid fa-language interactable`;
            button.title = '翻译 / 重译';
            button.tabIndex = 0;
            insertButtonBeforeHint(buttonsContainer, button);
        }
    } else if (existingTranslate) {
        existingTranslate.remove();
    }

    // 3) 暂存译文重新插入按钮（仅当该消息存在未插入的暂存译文时显示）
    if (Number.isInteger(mesId) && mesId >= 0) {
        syncPendingReinsertButton(mesId);
    }
}

function addButtonsToAllMessages() {
    const settings = getSettings();
    if (!settings.enabled) {
        document.querySelectorAll(`.${BUTTON_CLASS}`).forEach((el) => el.remove());
    }
    if (!settings.translateEnabled) {
        document.querySelectorAll(`.${TRANSLATE_BUTTON_CLASS}`).forEach((el) => el.remove());
    }
    if (!settings.enabled && !settings.translateEnabled && pendingTranslations.size === 0) {
        document.querySelectorAll(`.${REINSERT_BUTTON_CLASS}`).forEach((el) => el.remove());
        return;
    }
    document.querySelectorAll('#chat .mes').forEach((el) => addButtonToMessage(el));
}

// 事件委托：点击消息栏上的 去八股 / 翻译 / 重新插入 按钮
async function onButtonClick(event) {
    const reinsertBtn = event.target.closest(`.${REINSERT_BUTTON_CLASS}`);
    if (reinsertBtn) {
        const messageBlock = reinsertBtn.closest('.mes');
        const mesId = messageBlock?.getAttribute('mesid');
        if (mesId === null || mesId === undefined) return;
        await reinsertPendingTranslation(Number(mesId));
        return;
    }

    const translateBtn = event.target.closest(`.${TRANSLATE_BUTTON_CLASS}`);
    if (translateBtn) {
        if (translateBtn.classList.contains('decliche_busy')) return;
        const messageBlock = translateBtn.closest('.mes');
        const mesId = messageBlock?.getAttribute('mesid');
        if (mesId === null || mesId === undefined) return;
        await translateMessage(Number(mesId), { fromAuto: false, chainAutoDecliche: false });
        return;
    }

    const button = event.target.closest(`.${BUTTON_CLASS}`);
    if (!button) return;
    if (button.classList.contains('decliche_busy')) return;

    const messageBlock = button.closest('.mes');
    const mesId = messageBlock?.getAttribute('mesid');
    if (mesId === null || mesId === undefined) return;

    button.classList.add('decliche_busy', 'fa-spin');
    button.classList.replace('fa-broom', 'fa-spinner');
    try {
        await declicheMessage(Number(mesId));
    } finally {
        button.classList.remove('decliche_busy', 'fa-spin');
        button.classList.replace('fa-spinner', 'fa-broom');
    }
}

// ===========================================================================
// 智能门禁与条件表达式解析
// ===========================================================================

// 提取当前规则与表达式中涉及的全部有效标签名
function getKnownTags(settings, conditionExpr) {
    const tags = new Set(['clichés', 'cliches', 'repeat']);
    if (settings?.repeatTag) {
        const clean = settings.repeatTag.replace(/[<>/]/g, '').trim().toLowerCase();
        if (clean) tags.add(clean);
    }
    if (Array.isArray(settings?.repeatRules)) {
        for (const r of settings.repeatRules) {
            if (r?.tag) {
                const clean = r.tag.replace(/[<>/]/g, '').trim().toLowerCase();
                if (clean) tags.add(clean);
            }
        }
    }
    if (Array.isArray(settings?.regexRules)) {
        for (const r of settings.regexRules) {
            if (r?.replace) {
                const m = r.replace.match(/<([\p{L}\p{N}_-]+)(?:\s+[^>]*)?>/u);
                if (m) tags.add(m[1].toLowerCase());
            }
        }
    }
    if (conditionExpr) {
        const matches = conditionExpr.match(/<([\p{L}\p{N}_-]+)>/gu);
        if (matches) {
            for (const m of matches) {
                const clean = m.replace(/[<>/]/g, '').trim().toLowerCase();
                if (clean) tags.add(clean);
            }
        }
    }
    return tags;
}

// 统计文本中各标签的命中次数（只统计开标签，闭合标签被忽略，每对标签严格只计 1 次）
function countTagsInText(text, knownTags) {
    const counts = {};
    if (!text || typeof text !== 'string') {
        counts.total = 0;
        return counts;
    }
    let total = 0;
    for (const tag of knownTags) {
        counts[tag] = 0;
        try {
            const re = new RegExp('<' + tag + '(?:\\s+[^>]*)?>', 'giu');
            const matches = text.match(re);
            if (matches) {
                counts[tag] = matches.length;
            }
        } catch {}
    }
    // 汇总各主标签数量计算 total（cliches 与 clichés 互为别名，避免重复累加）
    const countedKeys = new Set();
    for (const [k, v] of Object.entries(counts)) {
        const normKey = k.replace(/é/g, 'e');
        if (!countedKeys.has(normKey)) {
            countedKeys.add(normKey);
            total += v;
        }
    }
    counts.total = total;
    return counts;
}

// 安全逻辑表达式求值器（不使用 eval，严格词法解析 + 递归下降 AST 求值）
function evaluateConditionSafe(expr, counts) {
    if (!expr || typeof expr !== 'string' || !expr.trim()) return true;

    // 1. 全角字符与复合比较符标准化
    let s = expr
        .replace(/（/g, ' ( ')
        .replace(/）/g, ' ) ')
        .replace(/＞＝/g, ' >= ')
        .replace(/＜＝/g, ' <= ')
        .replace(/＝＝/g, ' == ')
        .replace(/！＝/g, ' != ')
        .replace(/＆＆/g, ' && ')
        .replace(/｜｜/g, ' || ')
        .replace(/＞/g, ' > ')
        .replace(/＜/g, ' < ')
        .replace(/＝/g, ' == ')
        .replace(/＋/g, ' + ')
        .replace(/－/g, ' - ')
        .replace(/＊/g, ' * ');

    // 2. 逻辑关键词标准化（支持中英文 OR, AND, NOT）
    s = s.replace(/\b(?:OR|or)\b|(?:或者|或)/gu, ' || ')
         .replace(/\b(?:AND|and)\b|(?:并且|且)/gu, ' && ')
         .replace(/\b(?:NOT|not)\b|(?:非)/gu, ' ! ');

    // 3. 单等号、单 &、单 | 容错为标准逻辑/比较符
    s = s.replace(/(?<![><!=])=(?!=)/g, ' == ')
         .replace(/(?<!&)&(?!&)/g, ' && ')
         .replace(/(?<!\|)\|(?!\|)/g, ' || ');

    // 4. 剥离标签角括号：<clichés> -> clichés
    s = s.replace(/<([\p{L}\p{N}_]+)>/gu, ' $1 ');

    // 5. 替换变量标识符为实际数值
    const lowerCounts = {};
    for (const [k, v] of Object.entries(counts || {})) {
        lowerCounts[k.toLowerCase()] = Number(v) || 0;
        if (k.includes('é')) {
            lowerCounts[k.replace(/é/g, 'e').toLowerCase()] = Number(v) || 0;
        }
    }

    s = s.replace(/[\p{L}\p{N}_]+/gu, (match) => {
        const lower = match.toLowerCase();
        if (lower in lowerCounts) {
            return String(lowerCounts[lower]);
        }
        const noAccent = lower.replace(/é/g, 'e');
        if (noAccent in lowerCounts) {
            return String(lowerCounts[noAccent]);
        }
        if (/^\d+$/.test(match)) {
            return match;
        }
        return '0';
    });

    // 6. Tokenize
    const tokenRegex = /\s*(>=|<=|==|!=|&&|\|\||[><!+\-*/()]|\d+(?:\.\d+)?)\s*/g;
    const tokens = [];
    let lastIdx = 0;
    let m;
    while ((m = tokenRegex.exec(s)) !== null) {
        if (m.index !== lastIdx) {
            throw new Error('未识别的符号: ' + s.slice(lastIdx, m.index));
        }
        tokens.push(m[1]);
        lastIdx = tokenRegex.lastIndex;
    }
    if (lastIdx !== s.length) {
        throw new Error('未识别的符号: ' + s.slice(lastIdx));
    }

    // 7. Recursive descent parser
    let pos = 0;
    function peek() { return tokens[pos]; }
    function consume(expected) {
        const t = tokens[pos];
        if (expected && t !== expected) throw new Error('期望 ' + expected + ' 但收到 ' + t);
        pos++;
        return t;
    }

    function parseOr() {
        let left = parseAnd();
        while (peek() === '||') {
            consume('||');
            const right = parseAnd();
            left = (Boolean(left) || Boolean(right)) ? 1 : 0;
        }
        return left;
    }

    function parseAnd() {
        let left = parseCompare();
        while (peek() === '&&') {
            consume('&&');
            const right = parseCompare();
            left = (Boolean(left) && Boolean(right)) ? 1 : 0;
        }
        return left;
    }

    function parseCompare() {
        let left = parseAddSub();
        const op = peek();
        if (['>', '<', '>=', '<=', '==', '!='].includes(op)) {
            consume(op);
            const right = parseAddSub();
            switch (op) {
                case '>': return left > right ? 1 : 0;
                case '<': return left < right ? 1 : 0;
                case '>=': return left >= right ? 1 : 0;
                case '<=': return left <= right ? 1 : 0;
                case '==': return left === right ? 1 : 0;
                case '!=': return left !== right ? 1 : 0;
            }
        }
        return left;
    }

    function parseAddSub() {
        let left = parseMulDiv();
        while (peek() === '+' || peek() === '-') {
            const op = consume();
            const right = parseMulDiv();
            left = op === '+' ? left + right : left - right;
        }
        return left;
    }

    function parseMulDiv() {
        let left = parseUnary();
        while (peek() === '*' || peek() === '/') {
            const op = consume();
            const right = parseUnary();
            left = op === '*' ? left * right : (right === 0 ? 0 : left / right);
        }
        return left;
    }

    function parseUnary() {
        if (peek() === '!') {
            consume('!');
            return !parseUnary() ? 1 : 0;
        }
        if (peek() === '-') {
            consume('-');
            return -parseUnary();
        }
        return parsePrimary();
    }

    function parsePrimary() {
        const t = peek();
        if (t === '(') {
            consume('(');
            const val = parseOr();
            consume(')');
            return val;
        }
        if (/^\d+(?:\.\d+)?$/.test(t)) {
            consume();
            return Number(t);
        }
        throw new Error('语法错误，无法解析: ' + t);
    }

    const res = parseOr();
    if (pos < tokens.length) throw new Error('意外的多余符号: ' + tokens.slice(pos).join(' '));
    return Boolean(res);
}

// 检查单条消息是否满足智能触发条件
function checkSmartTrigger(messageId, settings, chat) {
    const message = chat?.[messageId];
    if (!message || typeof message.mes !== 'string') {
        return { shouldTrigger: false, reason: '消息内容为空' };
    }

    const prevMesRounds = Number.isInteger(Number(settings.prevMesRounds)) && Number(settings.prevMesRounds) > 0
        ? Number(settings.prevMesRounds)
        : 0;

    const maxRepeatRounds = getMaxRepeatRounds(settings);

    const neededRounds = Math.max(prevMesRounds, maxRepeatRounds);
    const allPrevTexts = neededRounds > 0 ? getPreviousAiMessages(chat, messageId, neededRounds, settings) : [];

    const processedText = buildTextForModel(message.mes, settings, allPrevTexts);

    const conditionExpr = (settings.smartCondition || '').trim() || '<clichés> >= 2 || <repeat> >= 2 || (<clichés> + <repeat> >= 3)';
    const knownTags = getKnownTags(settings, conditionExpr);
    const tagCounts = countTagsInText(processedText, knownTags);

    try {
        const passed = evaluateConditionSafe(conditionExpr, tagCounts);
        const countSummary = Object.entries(tagCounts)
            .filter(([k]) => k !== 'cliches')
            .map(([k, v]) => `${k}=${v}`)
            .join(', ');
        return {
            shouldTrigger: passed,
            tagCounts,
            reason: `标记统计 [${countSummary}]，判定公式 [${conditionExpr}] => ${passed ? '达标触发' : '未达标静默'}`,
        };
    } catch (e) {
        console.warn(`${LOG} 智能条件判定异常，安全降级触发:`, e);
        return { shouldTrigger: true, syntaxError: true, tagCounts, reason: `语法解析异常 [${e.message}]，降级触发` };
    }
}

// ===========================================================================
// 事件处理
// ===========================================================================

// 仅允许新接收消息触发自动去八股，并按 (swipe_id, gen_finished/send_date) 去重，
// 防止其他插件（如 MVU/JS-Slash-Runner/ST-Prompt-Template）刷新楼层重发 CHARACTER_MESSAGE_RENDERED 导致二次触发。
const pendingAutoMessageIds = new Set();
const autoHandledSignatures = new WeakMap();

function normalizeAutoTimestamp(ts) {
    if (!ts) return '';
    if (ts instanceof Date) return String(ts.getTime());
    const parsed = Date.parse(ts);
    return Number.isNaN(parsed) ? String(ts) : String(parsed);
}

function getAutoHandleSignature(message) {
    const swipeId = message?.swipe_id ?? 0;
    const finished = normalizeAutoTimestamp(message?.gen_finished ?? message?.send_date);
    return `${swipeId}::${finished}`;
}

function hasAutoHandled(message, sig) {
    const set = message && autoHandledSignatures.get(message);
    return set ? set.has(sig) : false;
}

function markAutoHandled(message, sig) {
    if (!message || typeof message !== 'object') return;
    let set = autoHandledSignatures.get(message);
    if (!set) {
        set = new Set();
        autoHandledSignatures.set(message, set);
    }
    set.add(sig);
}

function onMessageReceived(messageId) {
    const id = Number(messageId);
    if (Number.isInteger(id) && id >= 0) {
        pendingAutoMessageIds.add(id);
    }
}

async function runAutoDeclicheCheck(id, settings, chat) {
    // 智能门禁判定
    if (settings.autoTriggerMode === 'smart') {
        const smartResult = checkSmartTrigger(id, settings, chat);
        if (!smartResult.shouldTrigger) {
            console.debug(`${LOG} 智能门禁拦截 (消息 #${id}): ${smartResult.reason}`);
            return;
        }
        console.log(`${LOG} 智能门禁通过 (消息 #${id}): ${smartResult.reason}，启动去八股。`);
    }

    setMessageButtonSpinning(id, BUTTON_CLASS, 'fa-broom', true);
    try {
        await declicheMessage(id);
    } catch (error) {
        console.error(`${LOG} 自动去八股失败:`, error);
    } finally {
        setMessageButtonSpinning(id, BUTTON_CLASS, 'fa-broom', false);
    }
}

async function onCharacterMessageRendered(messageId) {
    const id = Number(messageId);
    const isNewlyReceived = pendingAutoMessageIds.delete(id);

    const settings = getSettings();
    const messageBlock = document.querySelector(`#chat .mes[mesid="${messageId}"]`);
    if (messageBlock) addButtonToMessage(messageBlock);

    const shouldAutoTranslate = Boolean(settings.translateEnabled && settings.translateAutoMode);
    const shouldAutoDecliche = Boolean(settings.enabled && settings.autoMode);
    if (!shouldAutoTranslate && !shouldAutoDecliche) return;

    const context = getContext();
    const message = context.chat?.[messageId];
    if (!message || message.is_user || message.is_system) return;

    if (!isNewlyReceived) {
        console.debug(`${LOG} 跳过非新接收消息的二次渲染触发 (消息 #${id})`);
        return;
    }

    const sig = getAutoHandleSignature(message);
    if (hasAutoHandled(message, sig)) {
        console.debug(`${LOG} 消息 #${id} (${sig}) 已执行过自动处理判定，跳过重复触发。`);
        return;
    }
    markAutoHandled(message, sig);

    // 1) 若开启自动翻译，先执行翻译插入
    if (shouldAutoTranslate) {
        try {
            const trRes = await translateMessage(id, {
                fromAuto: true,
                chainAutoDecliche: shouldAutoDecliche,
            });
            if (trRes?.status === 'pending_anchor') {
                console.log(`${LOG} 消息 #${id} 翻译结果已暂存，等待手动补全锚点后重新插入再决定是否触发去八股。`);
                return;
            }
            if (trRes?.status !== 'inserted') {
                if (shouldAutoDecliche) {
                    console.log(`${LOG} 消息 #${id} 自动翻译未成功插入 (${trRes?.status})，跳过后续自动去八股。`);
                }
                return;
            }
        } catch (error) {
            console.error(`${LOG} 自动翻译失败:`, error);
            return;
        }
    }

    // 2) 若开启自动去八股，对最新消息（含刚插入的译文）执行智能门禁与去八股
    if (shouldAutoDecliche) {
        const latestSettings = getSettings();
        await runAutoDeclicheCheck(id, latestSettings, getContext().chat);
    }
}

// ===========================================================================
// 模型列表拉取
// ===========================================================================

async function fetchModelsForProfile(profileId) {
    const context = getContext();
    const profile = context.extensionSettings?.connectionManager?.profiles?.find((p) => p.id === profileId);
    if (!profile) throw new Error('未找到所选连接配置');

    const apiMap = context.CONNECT_API_MAP?.[profile.api];
    if (!apiMap || apiMap.selected !== 'openai' || !apiMap.source) {
        throw new Error('该连接配置类型暂不支持拉取模型列表（仅支持 Chat Completion 类）');
    }

    const proxies = context.extensionSettings?.connectionManager?.proxies
        ?? extension_settings?.connectionManager?.proxies ?? [];
    const proxyPreset = Array.isArray(proxies) ? proxies.find((p) => p.name === profile.proxy) : undefined;

    const data = {
        chat_completion_source: apiMap.source,
        secret_id: profile['secret-id'],
        reverse_proxy: proxyPreset?.url,
        proxy_password: proxyPreset?.password,
        custom_url: profile['api-url'],
    };

    const response = await fetch('/api/backends/chat-completions/status', {
        method: 'POST',
        headers: getRequestHeaders(),
        body: JSON.stringify(data),
        cache: 'no-cache',
    });

    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const json = await response.json();
    const list = Array.isArray(json?.data) ? json.data : [];
    return list.map((m) => (typeof m === 'string' ? m : (m.id || m.model))).filter(Boolean).sort();
}

// ===========================================================================
// 设置 UI — 通用
// ===========================================================================

function populateProfiles() {
    const settings = getSettings();
    const context = getContext();
    const profiles = context.extensionSettings?.connectionManager?.profiles ?? [];

    const $select = $('#decliche_profile');
    $select.empty();
    $select.append($('<option>', { value: '', text: '— 请选择连接配置 —' }));
    for (const profile of profiles) {
        $select.append($('<option>', { value: profile.id, text: profile.name }));
    }
    $select.val(settings.profileId || '');

    const $trSelect = $('#decliche_translate_profile');
    if ($trSelect.length) {
        $trSelect.empty();
        $trSelect.append($('<option>', { value: '', text: '— 留空：复用主连接配置 —' }));
        for (const profile of profiles) {
            $trSelect.append($('<option>', { value: profile.id, text: profile.name }));
        }
        $trSelect.val(settings.translateProfileId || '');
    }
}

// ===========================================================================
// 设置 UI — 卡片折叠与徽章
// ===========================================================================

function updateCardBadges() {
    const settings = getSettings();
    const regexCount = Array.isArray(settings.regexRules) ? settings.regexRules.length : 0;
    const repeatCount = Array.isArray(settings.repeatRules) ? settings.repeatRules.length : 0;
    const promptCount = Array.isArray(settings.prompts) ? settings.prompts.length : 0;
    const trPromptCount = Array.isArray(settings.translatePrompts) ? settings.translatePrompts.length : 0;
    const activeTrPreset = ensureTranslatePresets(settings);

    $('.dc-regex-count-badge').text(`${regexCount} 条规则`);
    $('.dc-repeat-count-badge').text(`${repeatCount} 条规则`);
    $('.dc-prompt-count-badge').text(`${promptCount} 条消息`);
    $('.dc-translate-prompt-count-badge').text(`${activeTrPreset.name} · ${trPromptCount} 条消息`);
}

// UI 展开/折叠与 Tab 状态持久化（存储在 localStorage，不污染扩展配置导出）
const UI_STATE_STORAGE_KEY = 'decliche_ui_state_v1';
const VALID_TABS = ['general', 'connection', 'prompts', 'translate'];

function createDefaultUIState() {
    return {
        drawerOpen: false,
        activeTab: 'general',
        cards: {},
        expandedItems: { prompts: [], translatePrompts: [], regex: [], repeat: [] },
    };
}

let uiState = createDefaultUIState();
let isRestoringDrawer = false;

// 条目展开状态记忆（默认全部折叠；用 WeakSet 关联规则对象，重排时不丢失状态）
let expandedPrompts = new WeakSet();
let expandedTranslatePrompts = new WeakSet();
let expandedRegexRules = new WeakSet();
let expandedRepeatRules = new WeakSet();

function getUIItemBinding(kind) {
    const settings = getSettings();
    if (kind === 'prompts') return { list: settings.prompts, set: expandedPrompts };
    if (kind === 'translatePrompts') return { list: settings.translatePrompts, set: expandedTranslatePrompts };
    if (kind === 'regex') return { list: settings.regexRules, set: expandedRegexRules };
    if (kind === 'repeat') return { list: settings.repeatRules, set: expandedRepeatRules };
    return null;
}

function hydrateExpandedItemSets() {
    expandedPrompts = new WeakSet();
    expandedTranslatePrompts = new WeakSet();
    expandedRegexRules = new WeakSet();
    expandedRepeatRules = new WeakSet();
    for (const kind of ['prompts', 'translatePrompts', 'regex', 'repeat']) {
        const binding = getUIItemBinding(kind);
        const indices = uiState.expandedItems?.[kind];
        if (!binding || !Array.isArray(binding.list) || !Array.isArray(indices)) continue;
        for (const idx of indices) {
            if (Number.isInteger(idx) && idx >= 0 && idx < binding.list.length && binding.list[idx]) {
                binding.set.add(binding.list[idx]);
            }
        }
    }
}

function loadUIState() {
    uiState = createDefaultUIState();
    try {
        const raw = localStorage.getItem(UI_STATE_STORAGE_KEY);
        if (raw) {
            const parsed = JSON.parse(raw);
            if (parsed && typeof parsed === 'object') {
                uiState.drawerOpen = Boolean(parsed.drawerOpen);
                uiState.activeTab = VALID_TABS.includes(parsed.activeTab) ? parsed.activeTab : 'general';
                if (parsed.cards && typeof parsed.cards === 'object' && !Array.isArray(parsed.cards)) {
                    for (const [cardId, isOpen] of Object.entries(parsed.cards)) {
                        uiState.cards[cardId] = Boolean(isOpen);
                    }
                }
                if (parsed.expandedItems && typeof parsed.expandedItems === 'object') {
                    for (const kind of ['prompts', 'translatePrompts', 'regex', 'repeat']) {
                        const arr = parsed.expandedItems[kind];
                        if (Array.isArray(arr)) {
                            uiState.expandedItems[kind] = arr.filter((n) => Number.isInteger(n) && n >= 0);
                        }
                    }
                }
            }
        }
    } catch (error) {
        console.warn(`${LOG} 读取 UI 状态失败，回退默认折叠状态。`, error);
        uiState = createDefaultUIState();
    }
    hydrateExpandedItemSets();
}

function saveUIState() {
    try {
        localStorage.setItem(UI_STATE_STORAGE_KEY, JSON.stringify(uiState));
    } catch (error) {
        console.warn(`${LOG} 保存 UI 状态失败。`, error);
    }
}

function collectExpandedIndices(kind) {
    const binding = getUIItemBinding(kind);
    if (!binding || !Array.isArray(binding.list)) return [];
    const indices = [];
    binding.list.forEach((item, idx) => {
        if (item && binding.set.has(item)) {
            indices.push(idx);
        }
    });
    return indices;
}

function syncExpandedItemsToStorage(kind) {
    if (!uiState.expandedItems || typeof uiState.expandedItems !== 'object') {
        uiState.expandedItems = { prompts: [], translatePrompts: [], regex: [], repeat: [] };
    }
    uiState.expandedItems[kind] = collectExpandedIndices(kind);
    saveUIState();
}

function syncAllExpandedItemsToStorage() {
    uiState.expandedItems = {
        prompts: collectExpandedIndices('prompts'),
        translatePrompts: collectExpandedIndices('translatePrompts'),
        regex: collectExpandedIndices('regex'),
        repeat: collectExpandedIndices('repeat'),
    };
    saveUIState();
}

function setActiveTab(tab, persist = false) {
    const targetTab = VALID_TABS.includes(tab) ? tab : 'general';
    $('#decliche_settings .dc-tab').removeClass('active');
    $(`#decliche_settings .dc-tab[data-tab="${targetTab}"]`).addClass('active');
    $('#decliche_settings .dc-tab-panel').removeClass('active');
    $(`#decliche_settings .dc-tab-panel[data-panel="${targetTab}"]`).addClass('active');
    if (persist) {
        uiState.activeTab = targetTab;
        saveUIState();
    }
}

function applyUIState() {
    setActiveTab(uiState.activeTab, false);

    $('#decliche_settings .dc-collapsible-card').each(function () {
        const cardId = $(this).attr('data-card-id');
        if (!cardId) return;
        $(this).toggleClass('dc-card-collapsed', uiState.cards[cardId] !== true);
    });

    if (uiState.drawerOpen === true) {
        const $drawer = $('#decliche_settings > .inline-drawer');
        const $toggle = $drawer.children('.inline-drawer-toggle');
        const $icon = $toggle.find('.inline-drawer-icon');
        const $content = $drawer.children('.inline-drawer-content');
        if ($icon.hasClass('down')) {
            isRestoringDrawer = true;
            try {
                $toggle.trigger('click');
                if ($icon.hasClass('down')) {
                    $icon.removeClass('down fa-circle-chevron-down').addClass('up fa-circle-chevron-up');
                    $content.show();
                }
            } finally {
                isRestoringDrawer = false;
            }
        }
    }
}

// ===========================================================================
// 设置 UI — 提示词设计器
// ===========================================================================

const ROLE_NAMES = { system: '系统', user: '用户', assistant: 'AI' };

function renderPromptDesigner() {
    const settings = getSettings();
    const $list = $('#decliche_prompt_list');
    $list.empty();

    const tpl = document.getElementById('decliche_prompt_item_tpl');
    if (!tpl) return;

    const total = settings.prompts.length;
    settings.prompts.forEach((prompt, index) => {
        const node = tpl.content.firstElementChild.cloneNode(true);
        const $item = $(node);
        $item.attr('data-index', index);

        $item.find('.dc-role-select').val(prompt.role || 'user');
        $item.find('.dc-prompt-name').text(`消息 ${index + 1} · ${ROLE_NAMES[prompt.role] || '用户'}`);
        $item.find('.dc-prompt-content').val(prompt.content || '');

        const previewText = (prompt.content || '').trim().replace(/\s+/g, ' ');
        $item.find('.dc-prompt-preview').text(previewText ? `: ${previewText}` : ' (空)');

        // 边界控制按钮禁用态
        if (index === 0) {
            $item.find('.dc-move-top-prompt, .dc-move-up').addClass('dc-disabled').attr('title', '已在顶部');
        }
        if (index === total - 1) {
            $item.find('.dc-move-down').addClass('dc-disabled').attr('title', '已在底部');
        }

        // 维持折叠状态（默认折叠，仅展开记忆中的条目）
        if (!expandedPrompts.has(prompt)) {
            $item.addClass('dc-item-collapsed');
        }

        $list.append($item);

        // 必须在 append 到 DOM 之后再切换可见性：jQuery 的 .toggle/.show
        // 对游离节点会崩（Cannot read properties of null）。用 class 控制更稳。
        const hasMes = /\{\{mes\}\}/.test(prompt.content || '');
        $item.find('.dc-mes-flag').toggleClass('dc-hidden', !hasMes);
        const hasPrevMes = /\{\{prev_mes\}\}/.test(prompt.content || '');
        $item.find('.dc-prev-mes-flag').toggleClass('dc-hidden', !hasPrevMes);
    });

    // 至少一条含 {{mes}} 的校验提示
    const anyMes = settings.prompts.some((p) => /\{\{mes\}\}/.test(p.content || ''));
    $('#decliche_prompt_list').toggleClass('dc-missing-mes', !anyMes);
    initPromptSortable();
    updateCardBadges();
}

function initPromptSortable() {
    const $list = $('#decliche_prompt_list');
    if (!$list.length || typeof $list.sortable !== 'function') return;
    if ($list.sortable('instance')) {
        $list.sortable('destroy');
    }
    const settings = getSettings();
    $list.sortable({
        handle: '.dc-drag-handle',
        axis: 'y',
        placeholder: 'ui-sortable-placeholder',
        delay: 50,
        stop: function () {
            const newPrompts = [];
            $list.children('.dc-prompt-item').each(function () {
                const oldIndex = Number($(this).attr('data-index'));
                if (settings.prompts[oldIndex]) {
                    newPrompts.push(settings.prompts[oldIndex]);
                }
            });
            if (newPrompts.length === settings.prompts.length) {
                settings.prompts = newPrompts;
                saveSettingsDebounced();
                syncExpandedItemsToStorage('prompts');
            }
            renderPromptDesigner();
        },
    });
}

function bindPromptDesignerEvents() {
    const settings = getSettings();
    const $list = $('#decliche_prompt_list');

    // 折叠/展开单条消息
    $list.on('click', '.dc-collapse-prompt', function (e) {
        e.stopPropagation();
        const $item = $(this).closest('.dc-prompt-item');
        const index = Number($item.attr('data-index'));
        const isCollapsed = $item.toggleClass('dc-item-collapsed').hasClass('dc-item-collapsed');
        const p = settings.prompts[index];
        if (p) {
            if (isCollapsed) expandedPrompts.delete(p);
            else expandedPrompts.add(p);
            syncExpandedItemsToStorage('prompts');
        }
    });

    $list.on('click', '.dc-prompt-head', function (e) {
        if ($(e.target).closest('input, select, textarea, .dc-mini-btn, .dc-mes-flag, .dc-prev-mes-flag').length) return;
        const $item = $(this).closest('.dc-prompt-item');
        const index = Number($item.attr('data-index'));
        const isCollapsed = $item.toggleClass('dc-item-collapsed').hasClass('dc-item-collapsed');
        const p = settings.prompts[index];
        if (p) {
            if (isCollapsed) expandedPrompts.delete(p);
            else expandedPrompts.add(p);
            syncExpandedItemsToStorage('prompts');
        }
    });

    // 全部折叠 / 展开消息
    $('#decliche_toggle_all_prompts').on('click', function () {
        const $items = $('#decliche_prompt_list .dc-prompt-item');
        const allCollapsed = $items.toArray().every((el) => $(el).hasClass('dc-item-collapsed'));
        const willCollapse = !allCollapsed;
        $items.toggleClass('dc-item-collapsed', willCollapse);
        if (Array.isArray(settings.prompts)) {
            settings.prompts.forEach((p) => {
                if (willCollapse) expandedPrompts.delete(p);
                else expandedPrompts.add(p);
            });
            syncExpandedItemsToStorage('prompts');
        }
    });

    // 角色变更
    $list.on('change', '.dc-role-select', function () {
        const index = Number($(this).closest('.dc-prompt-item').attr('data-index'));
        settings.prompts[index].role = String($(this).val());
        saveSettingsDebounced();
        renderPromptDesigner();
    });

    // 内容变更
    $list.on('input', '.dc-prompt-content', function () {
        const $item = $(this).closest('.dc-prompt-item');
        const index = Number($item.attr('data-index'));
        settings.prompts[index].content = String($(this).val());
        const hasMes = /\{\{mes\}\}/.test(settings.prompts[index].content);
        $item.find('.dc-mes-flag').toggleClass('dc-hidden', !hasMes);
        const hasPrevMes = /\{\{prev_mes\}\}/.test(settings.prompts[index].content);
        $item.find('.dc-prev-mes-flag').toggleClass('dc-hidden', !hasPrevMes);
        const anyMes = settings.prompts.some((p) => /\{\{mes\}\}/.test(p.content || ''));
        $list.toggleClass('dc-missing-mes', !anyMes);
        const previewText = (settings.prompts[index].content || '').trim().replace(/\s+/g, ' ');
        $item.find('.dc-prompt-preview').text(previewText ? `: ${previewText}` : ' (空)');
        saveSettingsDebounced();
    });

    // 删除
    $list.on('click', '.dc-del-prompt', function (e) {
        e.stopPropagation();
        const index = Number($(this).closest('.dc-prompt-item').attr('data-index'));
        if (settings.prompts.length <= 1) {
            toastr.warning('至少需要保留一条消息。', LOG);
            return;
        }
        settings.prompts.splice(index, 1);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('prompts');
        renderPromptDesigner();
    });

    // 置顶
    $list.on('click', '.dc-move-top-prompt', function (e) {
        e.stopPropagation();
        const index = Number($(this).closest('.dc-prompt-item').attr('data-index'));
        if (index <= 0 || !settings.prompts[index]) return;
        const [p] = settings.prompts.splice(index, 1);
        settings.prompts.unshift(p);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('prompts');
        renderPromptDesigner();
    });

    // 上移
    $list.on('click', '.dc-move-up', function (e) {
        e.stopPropagation();
        const index = Number($(this).closest('.dc-prompt-item').attr('data-index'));
        if (index <= 0 || !settings.prompts[index]) return;
        [settings.prompts[index - 1], settings.prompts[index]] = [settings.prompts[index], settings.prompts[index - 1]];
        saveSettingsDebounced();
        syncExpandedItemsToStorage('prompts');
        renderPromptDesigner();
    });

    // 下移
    $list.on('click', '.dc-move-down', function (e) {
        e.stopPropagation();
        const index = Number($(this).closest('.dc-prompt-item').attr('data-index'));
        if (index < 0 || index >= settings.prompts.length - 1 || !settings.prompts[index]) return;
        [settings.prompts[index + 1], settings.prompts[index]] = [settings.prompts[index], settings.prompts[index + 1]];
        saveSettingsDebounced();
        syncExpandedItemsToStorage('prompts');
        renderPromptDesigner();
    });

    // 添加
    $('#decliche_add_prompt').on('click', function () {
        const newPrompt = { role: 'user', content: '' };
        settings.prompts.push(newPrompt);
        expandedPrompts.add(newPrompt);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('prompts');
        renderPromptDesigner();
    });

    // 恢复默认
    $('#decliche_reset_prompts').on('click', function () {
        settings.prompts = structuredClone(DEFAULT_PROMPTS);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('prompts');
        renderPromptDesigner();
        toastr.info('已恢复默认提示词。', LOG);
    });
}

// ===========================================================================
// 设置 UI — 符号对净化
// ===========================================================================

function updatePurgeItemModeUI($item, mode) {
    const isRegex = mode === 'regex';
    $item.find('.dc-purge-mode').val(isRegex ? 'regex' : 'pair');
    $item.find('.dc-purge-pair-fields').toggleClass('dc-hidden', isRegex);
    $item.find('.dc-purge-regex-field').toggleClass('dc-hidden', !isRegex);
}

function validatePurgeRegexInput($input) {
    const raw = String($input.val() ?? '').trim();
    if (!raw) {
        $input.removeClass('dc-input-invalid').attr('title', '');
        return;
    }
    try {
        parseRegexPattern(raw);
        $input.removeClass('dc-input-invalid').attr('title', '');
    } catch (e) {
        $input.addClass('dc-input-invalid').attr('title', `正则表达式语法有误：${e.message || e}`);
    }
}

function renderPurgeRulesList($list, rulesKey) {
    const settings = getSettings();
    if (!$list.length) return;
    $list.empty();

    const tpl = document.getElementById('decliche_purge_item_tpl');
    if (!tpl) return;

    if (!Array.isArray(settings[rulesKey]) || settings[rulesKey].length === 0) {
        settings[rulesKey] = [normalizePurgeRule(null)];
    } else {
        settings[rulesKey] = settings[rulesKey].map((r) => normalizePurgeRule(r));
    }

    settings[rulesKey].forEach((rule, index) => {
        const node = tpl.content.firstElementChild.cloneNode(true);
        const $item = $(node);
        $item.attr('data-index', index);
        $item.find('.dc-purge-start').val(rule.start ?? '');
        $item.find('.dc-purge-end').val(rule.end ?? '');
        const $patInput = $item.find('.dc-purge-pattern');
        $patInput.val(rule.pattern ?? '');
        updatePurgeItemModeUI($item, rule.mode);
        if (rule.mode === 'regex') {
            validatePurgeRegexInput($patInput);
        }
        $list.append($item);
    });
}

function bindPurgeRulesEvents($list, $addBtn, rulesKey, renderFn) {
    const settings = getSettings();

    // 模式切换（符号对 / 正则）
    $list.on('change', '.dc-purge-mode', function () {
        const $item = $(this).closest('.dc-purge-item');
        const index = Number($item.attr('data-index'));
        const mode = $(this).val() === 'regex' ? 'regex' : 'pair';
        if (settings[rulesKey]?.[index]) {
            settings[rulesKey][index].mode = mode;
            updatePurgeItemModeUI($item, mode);
            if (mode === 'regex') {
                validatePurgeRegexInput($item.find('.dc-purge-pattern'));
            }
            saveSettingsDebounced();
        }
    });

    // 起始符号输入
    $list.on('input', '.dc-purge-start', function () {
        const index = Number($(this).closest('.dc-purge-item').attr('data-index'));
        if (settings[rulesKey]?.[index]) {
            settings[rulesKey][index].start = String($(this).val());
            saveSettingsDebounced();
        }
    });

    // 结束符号输入
    $list.on('input', '.dc-purge-end', function () {
        const index = Number($(this).closest('.dc-purge-item').attr('data-index'));
        if (settings[rulesKey]?.[index]) {
            settings[rulesKey][index].end = String($(this).val());
            saveSettingsDebounced();
        }
    });

    // 排除正则输入
    $list.on('input', '.dc-purge-pattern', function () {
        const $input = $(this);
        const index = Number($input.closest('.dc-purge-item').attr('data-index'));
        validatePurgeRegexInput($input);
        if (settings[rulesKey]?.[index]) {
            settings[rulesKey][index].pattern = String($input.val());
            saveSettingsDebounced();
        }
    });

    // 删除规则
    $list.on('click', '.dc-del-purge', function () {
        const index = Number($(this).closest('.dc-purge-item').attr('data-index'));
        if (!Array.isArray(settings[rulesKey]) || settings[rulesKey].length <= 1) {
            settings[rulesKey] = [normalizePurgeRule(null)];
            renderFn();
            saveSettingsDebounced();
            return;
        }
        settings[rulesKey].splice(index, 1);
        saveSettingsDebounced();
        renderFn();
    });

    // 新增规则
    $addBtn.on('click', function () {
        if (!Array.isArray(settings[rulesKey])) settings[rulesKey] = [];
        settings[rulesKey].push(normalizePurgeRule(null));
        saveSettingsDebounced();
        renderFn();
    });
}

function renderPurgeRules() {
    renderPurgeRulesList($('#decliche_purge_list'), 'purgeRules');
}

function bindPurgeEvents() {
    bindPurgeRulesEvents($('#decliche_purge_list'), $('#decliche_add_purge'), 'purgeRules', renderPurgeRules);
}

// ===========================================================================
// 设置 UI — 自动翻译提示词设计器 & 内容净化
// ===========================================================================

function renderTranslatePurgeRules() {
    renderPurgeRulesList($('#decliche_translate_purge_list'), 'translatePurgeRules');
}

function bindTranslatePurgeEvents() {
    bindPurgeRulesEvents($('#decliche_translate_purge_list'), $('#decliche_translate_add_purge'), 'translatePurgeRules', renderTranslatePurgeRules);
}

function renderTranslatePresetBar() {
    const settings = getSettings();
    const active = ensureTranslatePresets(settings);
    const $select = $('#decliche_translate_preset_select');
    if (!$select.length) return;

    $select.empty();
    settings.translatePresets.forEach((preset) => {
        const effortLabel = settings.translatePresetSyncReasoning && preset.reasoningEffort
            ? ` [${REASONING_EFFORT_LABELS[preset.reasoningEffort] || preset.reasoningEffort}]`
            : '';
        const $opt = $('<option>').val(preset.id).text(`${preset.name}${effortLabel}`);
        $select.append($opt);
    });
    $select.val(active.id);

    $('#decliche_translate_preset_sync_reasoning').prop('checked', Boolean(settings.translatePresetSyncReasoning));
    $('#decliche_translate_preset_delete').toggleClass('dc-disabled', settings.translatePresets.length <= 1);
    const countText = `共 ${settings.translatePresets.length} 个预设`;
    $('#decliche_translate_preset_meta').text(countText);
}

function switchTranslatePreset(targetId, { notify = true } = {}) {
    const settings = getSettings();
    const oldActive = syncActiveTranslatePreset(settings, { syncReasoning: true });
    const target = settings.translatePresets.find((p) => p.id === targetId);
    if (!target) return false;
    if (oldActive.id === target.id) {
        renderTranslatePresetBar();
        return true;
    }

    settings.translateActivePresetId = target.id;
    settings.translatePrompts = structuredClone(target.prompts);
    let effortTip = '';
    if (settings.translatePresetSyncReasoning && VALID_REASONING_EFFORTS.has(target.reasoningEffort)) {
        settings.translateReasoningEffort = target.reasoningEffort;
        $('#decliche_translate_reasoning_effort').val(settings.translateReasoningEffort);
        effortTip = `（思考强度：${REASONING_EFFORT_LABELS[target.reasoningEffort] || target.reasoningEffort}）`;
    }
    saveSettingsDebounced();
    syncExpandedItemsToStorage('translatePrompts');
    renderTranslatePresetBar();
    renderTranslatePromptDesigner();
    if (notify) {
        toastr.info(`已切换翻译预设：${target.name}${effortTip}`, LOG);
    }
    return true;
}

function renderTranslatePromptDesigner() {
    const settings = getSettings();
    const $list = $('#decliche_translate_prompt_list');
    if (!$list.length) return;
    $list.empty();

    const tpl = document.getElementById('decliche_prompt_item_tpl');
    if (!tpl) return;

    const total = settings.translatePrompts.length;
    settings.translatePrompts.forEach((prompt, index) => {
        const node = tpl.content.firstElementChild.cloneNode(true);
        const $item = $(node);
        $item.attr('data-index', index);

        $item.find('.dc-role-select').val(prompt.role || 'user');
        $item.find('.dc-prompt-name').text(`消息 ${index + 1} · ${ROLE_NAMES[prompt.role] || '用户'}`);
        $item.find('.dc-prompt-content').val(prompt.content || '');

        const previewText = (prompt.content || '').trim().replace(/\s+/g, ' ');
        $item.find('.dc-prompt-preview').text(previewText ? `: ${previewText}` : ' (空)');

        if (index === 0) {
            $item.find('.dc-move-top-prompt, .dc-move-up').addClass('dc-disabled').attr('title', '已在顶部');
        }
        if (index === total - 1) {
            $item.find('.dc-move-down').addClass('dc-disabled').attr('title', '已在底部');
        }

        if (!expandedTranslatePrompts.has(prompt)) {
            $item.addClass('dc-item-collapsed');
        }

        $list.append($item);

        const content = prompt.content || '';
        $item.find('.dc-mes-flag').toggleClass('dc-hidden', !/\{\{mes\}\}/.test(content));
        $item.find('.dc-prev-mes-flag').toggleClass('dc-hidden', !/\{\{prev_mes\}\}/.test(content));
        $item.find('.dc-words-flag').toggleClass('dc-hidden', !/\{\{decliche_words\}\}/.test(content));
    });

    const anyMes = settings.translatePrompts.some((p) => /\{\{mes\}\}/.test(p.content || ''));
    $list.toggleClass('dc-missing-mes', !anyMes);
    initTranslatePromptSortable();
    updateCardBadges();
}

function initTranslatePromptSortable() {
    const $list = $('#decliche_translate_prompt_list');
    if (!$list.length || typeof $list.sortable !== 'function') return;
    if ($list.sortable('instance')) {
        $list.sortable('destroy');
    }
    const settings = getSettings();
    $list.sortable({
        handle: '.dc-drag-handle',
        axis: 'y',
        placeholder: 'ui-sortable-placeholder',
        delay: 50,
        stop: function () {
            const newPrompts = [];
            $list.children('.dc-prompt-item').each(function () {
                const oldIndex = Number($(this).attr('data-index'));
                if (settings.translatePrompts[oldIndex]) {
                    newPrompts.push(settings.translatePrompts[oldIndex]);
                }
            });
            if (newPrompts.length === settings.translatePrompts.length) {
                settings.translatePrompts = newPrompts;
                syncActiveTranslatePreset(settings);
                saveSettingsDebounced();
                syncExpandedItemsToStorage('translatePrompts');
            }
            renderTranslatePromptDesigner();
        },
    });
}

function bindTranslatePromptDesignerEvents() {
    const settings = getSettings();
    const $list = $('#decliche_translate_prompt_list');

    $list.on('click', '.dc-collapse-prompt', function (e) {
        e.stopPropagation();
        const $item = $(this).closest('.dc-prompt-item');
        const index = Number($item.attr('data-index'));
        const isCollapsed = $item.toggleClass('dc-item-collapsed').hasClass('dc-item-collapsed');
        const p = settings.translatePrompts[index];
        if (p) {
            if (isCollapsed) expandedTranslatePrompts.delete(p);
            else expandedTranslatePrompts.add(p);
            syncExpandedItemsToStorage('translatePrompts');
        }
    });

    $list.on('click', '.dc-prompt-head', function (e) {
        if ($(e.target).closest('input, select, textarea, .dc-mini-btn, .dc-mes-flag, .dc-prev-mes-flag, .dc-words-flag').length) return;
        const $item = $(this).closest('.dc-prompt-item');
        const index = Number($item.attr('data-index'));
        const isCollapsed = $item.toggleClass('dc-item-collapsed').hasClass('dc-item-collapsed');
        const p = settings.translatePrompts[index];
        if (p) {
            if (isCollapsed) expandedTranslatePrompts.delete(p);
            else expandedTranslatePrompts.add(p);
            syncExpandedItemsToStorage('translatePrompts');
        }
    });

    $('#decliche_translate_toggle_all_prompts').on('click', function () {
        const $items = $('#decliche_translate_prompt_list .dc-prompt-item');
        const allCollapsed = $items.toArray().every((el) => $(el).hasClass('dc-item-collapsed'));
        const willCollapse = !allCollapsed;
        $items.toggleClass('dc-item-collapsed', willCollapse);
        if (Array.isArray(settings.translatePrompts)) {
            settings.translatePrompts.forEach((p) => {
                if (willCollapse) expandedTranslatePrompts.delete(p);
                else expandedTranslatePrompts.add(p);
            });
            syncExpandedItemsToStorage('translatePrompts');
        }
    });

    $list.on('change', '.dc-role-select', function () {
        const index = Number($(this).closest('.dc-prompt-item').attr('data-index'));
        settings.translatePrompts[index].role = String($(this).val());
        syncActiveTranslatePreset(settings);
        saveSettingsDebounced();
        renderTranslatePromptDesigner();
    });

    $list.on('input', '.dc-prompt-content', function () {
        const $item = $(this).closest('.dc-prompt-item');
        const index = Number($item.attr('data-index'));
        const val = String($(this).val());
        settings.translatePrompts[index].content = val;
        syncActiveTranslatePreset(settings);
        $item.find('.dc-mes-flag').toggleClass('dc-hidden', !/\{\{mes\}\}/.test(val));
        $item.find('.dc-prev-mes-flag').toggleClass('dc-hidden', !/\{\{prev_mes\}\}/.test(val));
        $item.find('.dc-words-flag').toggleClass('dc-hidden', !/\{\{decliche_words\}\}/.test(val));
        const anyMes = settings.translatePrompts.some((p) => /\{\{mes\}\}/.test(p.content || ''));
        $list.toggleClass('dc-missing-mes', !anyMes);
        const previewText = val.trim().replace(/\s+/g, ' ');
        $item.find('.dc-prompt-preview').text(previewText ? `: ${previewText}` : ' (空)');
        saveSettingsDebounced();
    });

    $list.on('click', '.dc-del-prompt', function (e) {
        e.stopPropagation();
        const index = Number($(this).closest('.dc-prompt-item').attr('data-index'));
        if (settings.translatePrompts.length <= 1) {
            toastr.warning('至少需要保留一条翻译提示词消息。', LOG);
            return;
        }
        settings.translatePrompts.splice(index, 1);
        syncActiveTranslatePreset(settings);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('translatePrompts');
        renderTranslatePromptDesigner();
    });

    $list.on('click', '.dc-move-top-prompt', function (e) {
        e.stopPropagation();
        const index = Number($(this).closest('.dc-prompt-item').attr('data-index'));
        if (index <= 0 || !settings.translatePrompts[index]) return;
        const [p] = settings.translatePrompts.splice(index, 1);
        settings.translatePrompts.unshift(p);
        syncActiveTranslatePreset(settings);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('translatePrompts');
        renderTranslatePromptDesigner();
    });

    $list.on('click', '.dc-move-up', function (e) {
        e.stopPropagation();
        const index = Number($(this).closest('.dc-prompt-item').attr('data-index'));
        if (index <= 0 || !settings.translatePrompts[index]) return;
        [settings.translatePrompts[index - 1], settings.translatePrompts[index]] = [settings.translatePrompts[index], settings.translatePrompts[index - 1]];
        syncActiveTranslatePreset(settings);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('translatePrompts');
        renderTranslatePromptDesigner();
    });

    $list.on('click', '.dc-move-down', function (e) {
        e.stopPropagation();
        const index = Number($(this).closest('.dc-prompt-item').attr('data-index'));
        if (index < 0 || index >= settings.translatePrompts.length - 1 || !settings.translatePrompts[index]) return;
        [settings.translatePrompts[index + 1], settings.translatePrompts[index]] = [settings.translatePrompts[index], settings.translatePrompts[index + 1]];
        syncActiveTranslatePreset(settings);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('translatePrompts');
        renderTranslatePromptDesigner();
    });

    $('#decliche_translate_add_prompt').on('click', function () {
        const newPrompt = { role: 'user', content: '' };
        settings.translatePrompts.push(newPrompt);
        expandedTranslatePrompts.add(newPrompt);
        syncActiveTranslatePreset(settings);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('translatePrompts');
        renderTranslatePromptDesigner();
    });

    $('#decliche_translate_reset_prompts').on('click', async function () {
        const active = ensureTranslatePresets(settings);
        const ok = await confirmPresetAction('恢复默认翻译提示词', `确定要将当前预设「${active.name}」的消息重置为默认模板吗？（不会影响其他已保存预设）`);
        if (!ok) return;
        settings.translatePrompts = structuredClone(DEFAULT_TRANSLATE_PROMPTS);
        syncActiveTranslatePreset(settings);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('translatePrompts');
        renderTranslatePromptDesigner();
        toastr.info(`已将预设「${active.name}」恢复为默认翻译提示词。`, LOG);
    });

    // ==================== 翻译预设管理事件 ====================
    $('#decliche_translate_preset_select').on('change', function () {
        const targetId = String($(this).val() || '');
        switchTranslatePreset(targetId, { notify: true });
    });

    $('#decliche_translate_preset_sync_reasoning').on('change', function () {
        settings.translatePresetSyncReasoning = $(this).prop('checked');
        if (settings.translatePresetSyncReasoning) {
            syncActiveTranslatePreset(settings, { syncReasoning: true });
        }
        saveSettingsDebounced();
        renderTranslatePresetBar();
    });

    $('#decliche_translate_preset_save_as').on('click', async function () {
        const active = syncActiveTranslatePreset(settings, { syncReasoning: true });
        const name = await promptPresetName('另存当前翻译提示词为新预设', `${active.name} - 副本`);
        if (!name) return;
        const newPreset = {
            id: generateTranslatePresetId(),
            name,
            reasoningEffort: VALID_REASONING_EFFORTS.has(settings.translateReasoningEffort) ? settings.translateReasoningEffort : 'inherit',
            prompts: structuredClone(settings.translatePrompts),
        };
        settings.translatePresets.push(newPreset);
        settings.translateActivePresetId = newPreset.id;
        saveSettingsDebounced();
        renderTranslatePresetBar();
        renderTranslatePromptDesigner();
        toastr.success(`已另存为翻译预设：${name}`, LOG);
    });

    $('#decliche_translate_preset_new').on('click', async function () {
        syncActiveTranslatePreset(settings, { syncReasoning: true });
        const name = await promptPresetName('新建翻译预设（基于默认模板）', `预设 ${settings.translatePresets.length + 1}`);
        if (!name) return;
        const newPreset = {
            id: generateTranslatePresetId(),
            name,
            reasoningEffort: VALID_REASONING_EFFORTS.has(settings.translateReasoningEffort) ? settings.translateReasoningEffort : 'inherit',
            prompts: structuredClone(DEFAULT_TRANSLATE_PROMPTS),
        };
        settings.translatePresets.push(newPreset);
        settings.translateActivePresetId = newPreset.id;
        settings.translatePrompts = structuredClone(newPreset.prompts);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('translatePrompts');
        renderTranslatePresetBar();
        renderTranslatePromptDesigner();
        toastr.success(`已新建并切换到翻译预设：${name}`, LOG);
    });

    $('#decliche_translate_preset_rename').on('click', async function () {
        const active = ensureTranslatePresets(settings);
        const name = await promptPresetName('重命名当前翻译预设', active.name);
        if (!name || name === active.name) return;
        active.name = name;
        saveSettingsDebounced();
        renderTranslatePresetBar();
        updateCardBadges();
        toastr.success(`已重命名为：${name}`, LOG);
    });

    $('#decliche_translate_preset_delete').on('click', async function () {
        const active = ensureTranslatePresets(settings);
        if (settings.translatePresets.length <= 1) {
            toastr.warning('至少需要保留一个翻译预设。', LOG);
            return;
        }
        const ok = await confirmPresetAction('删除翻译预设', `确定要删除翻译预设「${active.name}」吗？此操作不可撤销。`);
        if (!ok) return;
        const idx = settings.translatePresets.findIndex((p) => p.id === active.id);
        if (idx >= 0) settings.translatePresets.splice(idx, 1);
        const next = settings.translatePresets[Math.min(idx, settings.translatePresets.length - 1)] || settings.translatePresets[0];
        settings.translateActivePresetId = next.id;
        settings.translatePrompts = structuredClone(next.prompts);
        if (settings.translatePresetSyncReasoning && VALID_REASONING_EFFORTS.has(next.reasoningEffort)) {
            settings.translateReasoningEffort = next.reasoningEffort;
            $('#decliche_translate_reasoning_effort').val(settings.translateReasoningEffort);
        }
        saveSettingsDebounced();
        syncExpandedItemsToStorage('translatePrompts');
        renderTranslatePresetBar();
        renderTranslatePromptDesigner();
        toastr.info(`已删除「${active.name}」，当前切换为「${next.name}」。`, LOG);
    });

    $('#decliche_translate_preset_export').on('click', function () {
        const active = syncActiveTranslatePreset(settings, { syncReasoning: true });
        const safeName = active.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || 'preset';
        downloadJson(`decliche-translate-preset-${safeName}.json`, {
            format: 'decliche-translate-preset',
            version: manifestVersion,
            exportedAt: new Date().toISOString(),
            name: active.name,
            reasoningEffort: active.reasoningEffort,
            prompts: structuredClone(active.prompts),
        });
        toastr.success(`已导出翻译预设：${active.name}`, LOG);
    });

    $('#decliche_translate_preset_import').on('click', function () {
        $('#decliche_translate_preset_import_file').trigger('click');
    });

    $('#decliche_translate_preset_import_file').on('change', async function () {
        const file = this.files && this.files[0];
        if (!file) return;
        try {
            const text = await file.text();
            const baseName = file.name.replace(/\.(json|txt)$/i, '').trim() || `导入预设 ${settings.translatePresets.length + 1}`;
            let importedName = baseName;
            let importedPrompts = null;
            let importedEffort = VALID_REASONING_EFFORTS.has(settings.translateReasoningEffort)
                ? settings.translateReasoningEffort
                : 'inherit';

            if (/\.txt$/i.test(file.name)) {
                const body = text.trim();
                if (!body) throw new Error('文本文件为空');
                importedPrompts = /\{\{mes\}\}/.test(body)
                    ? [{ role: 'system', content: body }]
                    : [
                        { role: 'system', content: body },
                        { role: 'user', content: '{{prev_mes}}\n\n{{decliche_words}}\n\n<待翻译原文>\n{{mes}}\n</待翻译原文>' },
                    ];
            } else {
                const raw = JSON.parse(text);
                if (Array.isArray(raw)) {
                    importedPrompts = sanitizeTranslatePromptArray(raw);
                } else if (raw && typeof raw === 'object') {
                    if (typeof raw.name === 'string' && raw.name.trim()) importedName = raw.name.trim();
                    if (typeof raw.reasoningEffort === 'string' && VALID_REASONING_EFFORTS.has(raw.reasoningEffort)) {
                        importedEffort = raw.reasoningEffort;
                    }
                    importedPrompts = sanitizeTranslatePromptArray(raw.prompts || raw.translatePrompts || raw.config?.translatePrompts);
                }
            }

            if (!importedPrompts) {
                toastr.error('文件格式无法识别为翻译预设（需包含有效消息列表或非空 .txt 提示词）。', LOG);
                return;
            }

            syncActiveTranslatePreset(settings, { syncReasoning: true });
            const newPreset = {
                id: generateTranslatePresetId(),
                name: importedName,
                reasoningEffort: importedEffort,
                prompts: importedPrompts,
            };
            settings.translatePresets.push(newPreset);
            settings.translateActivePresetId = newPreset.id;
            settings.translatePrompts = structuredClone(newPreset.prompts);
            if (settings.translatePresetSyncReasoning && VALID_REASONING_EFFORTS.has(newPreset.reasoningEffort)) {
                settings.translateReasoningEffort = newPreset.reasoningEffort;
                $('#decliche_translate_reasoning_effort').val(settings.translateReasoningEffort);
            }
            saveSettingsDebounced();
            syncExpandedItemsToStorage('translatePrompts');
            renderTranslatePresetBar();
            renderTranslatePromptDesigner();
            toastr.success(`已导入并切换到翻译预设：${importedName}`, LOG);
        } catch (error) {
            console.error(`${LOG} 导入翻译预设失败:`, error);
            toastr.error(`导入失败：${error.message}`, LOG);
        } finally {
            $(this).val('');
        }
    });
}

// ===========================================================================
// 设置 UI — 待优化正文正则处理
// ===========================================================================

function renderRegexRules() {
    const settings = getSettings();
    const $list = $('#decliche_regex_list');
    $list.empty();

    const tpl = document.getElementById('decliche_regex_item_tpl');
    if (!tpl) return;

    if (!Array.isArray(settings.regexRules) || settings.regexRules.length === 0) {
        settings.regexRules = [structuredClone(DEFAULT_REGEX_RULE)];
    }

    const total = settings.regexRules.length;
    settings.regexRules.forEach((rule, index) => {
        const node = tpl.content.firstElementChild.cloneNode(true);
        const $item = $(node);
        $item.attr('data-index', index);
        $item.find('.dc-regex-name').text(`规则 #${index + 1}`);
        $item.find('.dc-regex-find').val(rule.find ?? '');
        $item.find('.dc-regex-replace').val(rule.replace ?? '');

        const findShort = (rule.find ?? '').trim().replace(/\s+/g, ' ');
        const replaceShort = (rule.replace ?? '').trim().replace(/\s+/g, ' ');
        const preview = findShort ? `${findShort} → ${replaceShort}` : '(空规则)';
        $item.find('.dc-regex-preview').text(`: ${preview}`);

        // 边界控制按钮禁用态
        if (index === 0) {
            $item.find('.dc-move-top-regex, .dc-move-up-regex').addClass('dc-disabled').attr('title', '已在顶部');
        }
        if (index === total - 1) {
            $item.find('.dc-move-down-regex').addClass('dc-disabled').attr('title', '已在底部');
        }

        // 维持折叠状态（默认折叠，仅展开记忆中的条目）
        if (!expandedRegexRules.has(rule)) {
            $item.addClass('dc-item-collapsed');
        }

        $list.append($item);
    });

    initRegexSortable();
    updateCardBadges();
}

function initRegexSortable() {
    const $list = $('#decliche_regex_list');
    if (!$list.length || typeof $list.sortable !== 'function') return;
    if ($list.sortable('instance')) {
        $list.sortable('destroy');
    }
    const settings = getSettings();
    $list.sortable({
        handle: '.dc-drag-handle',
        axis: 'y',
        placeholder: 'ui-sortable-placeholder',
        delay: 50,
        stop: function () {
            const newRules = [];
            $list.children('.dc-regex-item').each(function () {
                const oldIndex = Number($(this).attr('data-index'));
                if (settings.regexRules[oldIndex]) {
                    newRules.push(settings.regexRules[oldIndex]);
                }
            });
            if (newRules.length === settings.regexRules.length) {
                settings.regexRules = newRules;
                saveSettingsDebounced();
                syncExpandedItemsToStorage('regex');
            }
            renderRegexRules();
        },
    });
}

function bindRegexEvents() {
    const settings = getSettings();
    const $list = $('#decliche_regex_list');

    // 折叠/展开单条规则
    $list.on('click', '.dc-collapse-regex', function (e) {
        e.stopPropagation();
        const $item = $(this).closest('.dc-regex-item');
        const index = Number($item.attr('data-index'));
        const isCollapsed = $item.toggleClass('dc-item-collapsed').hasClass('dc-item-collapsed');
        const rule = settings.regexRules[index];
        if (rule) {
            if (isCollapsed) expandedRegexRules.delete(rule);
            else expandedRegexRules.add(rule);
            syncExpandedItemsToStorage('regex');
        }
    });

    $list.on('click', '.dc-regex-head', function (e) {
        if ($(e.target).closest('input, select, textarea, .dc-mini-btn').length) return;
        const $item = $(this).closest('.dc-regex-item');
        const index = Number($item.attr('data-index'));
        const isCollapsed = $item.toggleClass('dc-item-collapsed').hasClass('dc-item-collapsed');
        const rule = settings.regexRules[index];
        if (rule) {
            if (isCollapsed) expandedRegexRules.delete(rule);
            else expandedRegexRules.add(rule);
            syncExpandedItemsToStorage('regex');
        }
    });

    // 全部折叠 / 展开
    $('#decliche_toggle_all_regex').on('click', function () {
        const $items = $('#decliche_regex_list .dc-regex-item');
        const allCollapsed = $items.toArray().every((el) => $(el).hasClass('dc-item-collapsed'));
        const willCollapse = !allCollapsed;
        $items.toggleClass('dc-item-collapsed', willCollapse);
        if (Array.isArray(settings.regexRules)) {
            settings.regexRules.forEach((r) => {
                if (willCollapse) expandedRegexRules.delete(r);
                else expandedRegexRules.add(r);
            });
            syncExpandedItemsToStorage('regex');
        }
    });

    function updateItemPreview($item, index) {
        const rule = settings.regexRules[index];
        if (!rule) return;
        const findShort = (rule.find ?? '').trim().replace(/\s+/g, ' ');
        const replaceShort = (rule.replace ?? '').trim().replace(/\s+/g, ' ');
        const preview = findShort ? `${findShort} → ${replaceShort}` : '(空规则)';
        $item.find('.dc-regex-preview').text(`: ${preview}`);
    }

    // 查找正则输入
    $list.on('input', '.dc-regex-find', function () {
        const $item = $(this).closest('.dc-regex-item');
        const index = Number($item.attr('data-index'));
        if (settings.regexRules[index]) {
            settings.regexRules[index].find = String($(this).val());
            updateItemPreview($item, index);
            saveSettingsDebounced();
        }
    });

    // 替换为输入
    $list.on('input', '.dc-regex-replace', function () {
        const $item = $(this).closest('.dc-regex-item');
        const index = Number($item.attr('data-index'));
        if (settings.regexRules[index]) {
            settings.regexRules[index].replace = String($(this).val());
            updateItemPreview($item, index);
            saveSettingsDebounced();
        }
    });

    // 删除规则
    $list.on('click', '.dc-del-regex', function (e) {
        e.stopPropagation();
        const index = Number($(this).closest('.dc-regex-item').attr('data-index'));
        if (settings.regexRules.length <= 1) {
            settings.regexRules = [{ find: '', replace: '' }];
            renderRegexRules();
            saveSettingsDebounced();
            syncExpandedItemsToStorage('regex');
            return;
        }
        settings.regexRules.splice(index, 1);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('regex');
        renderRegexRules();
    });

    // 置顶规则
    $list.on('click', '.dc-move-top-regex', function (e) {
        e.stopPropagation();
        const index = Number($(this).closest('.dc-regex-item').attr('data-index'));
        if (index <= 0 || !settings.regexRules[index]) return;
        const [rule] = settings.regexRules.splice(index, 1);
        settings.regexRules.unshift(rule);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('regex');
        renderRegexRules();
    });

    // 上移规则
    $list.on('click', '.dc-move-up-regex', function (e) {
        e.stopPropagation();
        const index = Number($(this).closest('.dc-regex-item').attr('data-index'));
        if (index <= 0 || !settings.regexRules[index]) return;
        [settings.regexRules[index - 1], settings.regexRules[index]] = [settings.regexRules[index], settings.regexRules[index - 1]];
        saveSettingsDebounced();
        syncExpandedItemsToStorage('regex');
        renderRegexRules();
    });

    // 下移规则
    $list.on('click', '.dc-move-down-regex', function (e) {
        e.stopPropagation();
        const index = Number($(this).closest('.dc-regex-item').attr('data-index'));
        if (index < 0 || index >= settings.regexRules.length - 1 || !settings.regexRules[index]) return;
        [settings.regexRules[index + 1], settings.regexRules[index]] = [settings.regexRules[index], settings.regexRules[index + 1]];
        saveSettingsDebounced();
        syncExpandedItemsToStorage('regex');
        renderRegexRules();
    });

    // 新增规则
    $('#decliche_add_regex').on('click', function () {
        if (!Array.isArray(settings.regexRules)) settings.regexRules = [];
        const newRule = { find: '', replace: '' };
        settings.regexRules.push(newRule);
        expandedRegexRules.add(newRule);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('regex');
        renderRegexRules();
    });
}

// ===========================================================================
// 设置 UI — 待优化正文高频词/重复词检测
// ===========================================================================

function renderRuleTiers($item, rule) {
    const $tiersList = $item.find('.dc-repeat-tiers-list');
    $tiersList.empty();
    if (!Array.isArray(rule.tiers) || rule.tiers.length === 0) {
        rule.tiers = [{ minCount: rule.minCount ?? 2, rounds: rule.rounds ?? 0 }];
    }
    const totalTiers = rule.tiers.length;
    rule.tiers.forEach((tier, tIdx) => {
        const roundsVal = tier.rounds ?? 0;
        const minVal = tier.minCount ?? 2;
        const $tierRow = $(`
            <div class="dc-repeat-tier-row" data-tier-index="${tIdx}">
                <span class="dc-repeat-tier-badge">阶梯 #${tIdx + 1}</span>
                <div class="dc-field dc-field-sm">
                    <label>频次阈值 m</label>
                    <input type="number" class="text_pole dc-repeat-min-count" min="1" max="100" step="1" value="${minVal}" title="频次 >= m 时触发包裹">
                </div>
                <div class="dc-field dc-field-sm">
                    <label>前文轮数 n</label>
                    <input type="number" class="text_pole dc-repeat-rounds" min="0" max="20" step="1" value="${roundsVal}" title="0 为仅限本回合，1~20 为回溯前 n 轮 AI 回复叠加统计">
                </div>
                <div class="dc-mini-btn dc-del-repeat-tier ${totalTiers <= 1 ? 'dc-disabled' : ''}" title="${totalTiers <= 1 ? '至少保留一个阶梯' : '删除此阶梯'}">
                    <i class="fa-solid fa-xmark"></i>
                </div>
            </div>
        `);
        $tiersList.append($tierRow);
    });
}

function renderRuleInjectTiers($item, rule) {
    const $list = $item.find('.dc-repeat-inject-tiers-list');
    $list.empty();
    if (!Array.isArray(rule.injectTiers)) {
        rule.injectTiers = [];
    }
    if (rule.injectTiers.length === 0) {
        $list.append('<div class="dc-repeat-tiers-empty">未配置（不参与主 API 注入）</div>');
        return;
    }
    rule.injectTiers.forEach((tier, tIdx) => {
        const minVal = sanitizePositiveInt(tier?.minCount, 2);
        const roundsVal = sanitizePositiveInt(tier?.rounds, 1);
        const $tierRow = $(`
            <div class="dc-repeat-inject-tier-row" data-tier-index="${tIdx}">
                <span class="dc-repeat-tier-badge">注入 #${tIdx + 1}</span>
                <div class="dc-field dc-field-sm">
                    <label>频次阈值 m</label>
                    <input type="number" class="text_pole dc-repeat-inject-min-count" min="1" max="100" step="1" value="${minVal}" title="最近 n 轮内频次 >= m 时注入标记">
                </div>
                <div class="dc-field dc-field-sm">
                    <label>最近轮数 n</label>
                    <input type="number" class="text_pole dc-repeat-inject-rounds" min="1" max="20" step="1" value="${roundsVal}" title="统计并标记最近 n 轮历史 AI 回复（最小 1 轮）">
                </div>
                <div class="dc-mini-btn dc-del-repeat-inject-tier" title="删除此注入阶梯">
                    <i class="fa-solid fa-xmark"></i>
                </div>
            </div>
        `);
        $list.append($tierRow);
    });
}

function formatRulePreview(rule) {
    const findShort = (rule?.find ?? '').trim().replace(/\s+/g, ' ');
    const modeText = rule?.mode === 'merged' ? '合并' : '独立';
    const tiers = Array.isArray(rule?.tiers) && rule.tiers.length > 0
        ? rule.tiers
        : [{ minCount: rule?.minCount ?? 2, rounds: rule?.rounds ?? 0 }];
    const tierDescs = tiers.map((t) => {
        const m = t?.minCount ?? 2;
        const r = t?.rounds ?? 0;
        return `>=${m}次/${r ? r + '轮' : '本回合'}`;
    });
    const tiersText = tierDescs.join(' 或 ');
    const injectTiers = Array.isArray(rule?.injectTiers) ? rule.injectTiers : [];
    if (!findShort) return '(空规则)';
    if (injectTiers.length > 0) {
        const injectText = injectTiers
            .map((t) => `>=${sanitizePositiveInt(t?.minCount, 2)}次/近${sanitizePositiveInt(t?.rounds, 1)}轮`)
            .join(' 或 ');
        return `${findShort} (去八股: ${tiersText} | 注入: ${injectText}, ${modeText})`;
    }
    return `${findShort} (${tiersText}, ${modeText})`;
}

function renderRepeatRules() {
    const settings = getSettings();
    const $list = $('#decliche_repeat_list');
    $list.empty();

    const tpl = document.getElementById('decliche_repeat_item_tpl');
    if (!tpl) return;

    if (!Array.isArray(settings.repeatRules) || settings.repeatRules.length === 0) {
        settings.repeatRules = [structuredClone(DEFAULT_REPEAT_RULE)];
    }

    const total = settings.repeatRules.length;
    settings.repeatRules.forEach((rule, index) => {
        const node = tpl.content.firstElementChild.cloneNode(true);
        const $item = $(node);
        $item.attr('data-index', index);
        $item.find('.dc-repeat-name').text(`规则 #${index + 1}`);
        $item.find('.dc-repeat-find').val(rule.find ?? '');
        $item.find('.dc-repeat-mode').val(rule.mode ?? 'individual');
        $item.find('.dc-repeat-custom-tag').val(rule.tag ?? '');
        $item.find('.dc-repeat-custom-inject-tag').val(rule.injectTag ?? '');

        renderRuleTiers($item, rule);
        renderRuleInjectTiers($item, rule);

        $item.find('.dc-repeat-preview').text(`: ${formatRulePreview(rule)}`);

        // 边界控制按钮禁用态
        if (index === 0) {
            $item.find('.dc-move-top-repeat, .dc-move-up-repeat').addClass('dc-disabled').attr('title', '已在顶部');
        }
        if (index === total - 1) {
            $item.find('.dc-move-down-repeat').addClass('dc-disabled').attr('title', '已在底部');
        }

        // 维持折叠状态（默认折叠，仅展开记忆中的条目）
        if (!expandedRepeatRules.has(rule)) {
            $item.addClass('dc-item-collapsed');
        }

        $list.append($item);
    });

    initRepeatSortable();
    updateCardBadges();
}

function initRepeatSortable() {
    const $list = $('#decliche_repeat_list');
    if (!$list.length || typeof $list.sortable !== 'function') return;
    if ($list.sortable('instance')) {
        $list.sortable('destroy');
    }
    const settings = getSettings();
    $list.sortable({
        handle: '.dc-drag-handle',
        axis: 'y',
        placeholder: 'ui-sortable-placeholder',
        delay: 50,
        stop: function () {
            const newRules = [];
            $list.children('.dc-repeat-item').each(function () {
                const oldIndex = Number($(this).attr('data-index'));
                if (settings.repeatRules[oldIndex]) {
                    newRules.push(settings.repeatRules[oldIndex]);
                }
            });
            if (newRules.length === settings.repeatRules.length) {
                settings.repeatRules = newRules;
                saveSettingsDebounced();
                syncExpandedItemsToStorage('repeat');
            }
            renderRepeatRules();
        },
    });
}

function bindRepeatEvents() {
    const settings = getSettings();
    const $list = $('#decliche_repeat_list');

    // 折叠/展开单条规则
    $list.on('click', '.dc-collapse-repeat', function (e) {
        e.stopPropagation();
        const $item = $(this).closest('.dc-repeat-item');
        const index = Number($item.attr('data-index'));
        const isCollapsed = $item.toggleClass('dc-item-collapsed').hasClass('dc-item-collapsed');
        const rule = settings.repeatRules[index];
        if (rule) {
            if (isCollapsed) expandedRepeatRules.delete(rule);
            else expandedRepeatRules.add(rule);
            syncExpandedItemsToStorage('repeat');
        }
    });

    $list.on('click', '.dc-repeat-head', function (e) {
        if ($(e.target).closest('input, select, textarea, .dc-mini-btn').length) return;
        const $item = $(this).closest('.dc-repeat-item');
        const index = Number($item.attr('data-index'));
        const isCollapsed = $item.toggleClass('dc-item-collapsed').hasClass('dc-item-collapsed');
        const rule = settings.repeatRules[index];
        if (rule) {
            if (isCollapsed) expandedRepeatRules.delete(rule);
            else expandedRepeatRules.add(rule);
            syncExpandedItemsToStorage('repeat');
        }
    });

    // 全部折叠 / 展开
    $('#decliche_toggle_all_repeat').on('click', function () {
        const $items = $('#decliche_repeat_list .dc-repeat-item');
        const allCollapsed = $items.toArray().every((el) => $(el).hasClass('dc-item-collapsed'));
        const willCollapse = !allCollapsed;
        $items.toggleClass('dc-item-collapsed', willCollapse);
        if (Array.isArray(settings.repeatRules)) {
            settings.repeatRules.forEach((r) => {
                if (willCollapse) expandedRepeatRules.delete(r);
                else expandedRepeatRules.add(r);
            });
            syncExpandedItemsToStorage('repeat');
        }
    });

    function updateItemPreview($item, index) {
        const rule = settings.repeatRules[index];
        if (!rule) return;
        $item.find('.dc-repeat-preview').text(`: ${formatRulePreview(rule)}`);
    }

    // 查找正则/多词输入
    $list.on('input', '.dc-repeat-find', function () {
        const $item = $(this).closest('.dc-repeat-item');
        const index = Number($item.attr('data-index'));
        if (settings.repeatRules[index]) {
            settings.repeatRules[index].find = String($(this).val());
            updateItemPreview($item, index);
            saveSettingsDebounced();
        }
    });

    // 自定义去八股标签输入
    $list.on('input', '.dc-repeat-custom-tag', function () {
        const $item = $(this).closest('.dc-repeat-item');
        const index = Number($item.attr('data-index'));
        if (settings.repeatRules[index]) {
            settings.repeatRules[index].tag = String($(this).val());
            saveSettingsDebounced();
        }
    });

    // 自定义主 API 注入标签输入
    $list.on('input', '.dc-repeat-custom-inject-tag', function () {
        const $item = $(this).closest('.dc-repeat-item');
        const index = Number($item.attr('data-index'));
        if (settings.repeatRules[index]) {
            settings.repeatRules[index].injectTag = String($(this).val());
            saveSettingsDebounced();
        }
    });

    // 频次阈值输入（更新当前阶梯）
    $list.on('input', '.dc-repeat-min-count', function () {
        const $item = $(this).closest('.dc-repeat-item');
        const index = Number($item.attr('data-index'));
        const tierIdx = Number($(this).closest('.dc-repeat-tier-row').attr('data-tier-index'));
        const rule = settings.repeatRules[index];
        if (rule) {
            if (!Array.isArray(rule.tiers)) rule.tiers = [{ minCount: rule.minCount ?? 2, rounds: rule.rounds ?? 0 }];
            const val = parseInt($(this).val(), 10);
            const sanitized = Number.isInteger(val) && val > 0 ? val : 2;
            if (rule.tiers[tierIdx]) {
                rule.tiers[tierIdx].minCount = sanitized;
            }
            if (tierIdx === 0) rule.minCount = sanitized;
            updateItemPreview($item, index);
            saveSettingsDebounced();
        }
    });

    // 前文轮数输入（更新当前阶梯）
    $list.on('input', '.dc-repeat-rounds', function () {
        const $item = $(this).closest('.dc-repeat-item');
        const index = Number($item.attr('data-index'));
        const tierIdx = Number($(this).closest('.dc-repeat-tier-row').attr('data-tier-index'));
        const rule = settings.repeatRules[index];
        if (rule) {
            if (!Array.isArray(rule.tiers)) rule.tiers = [{ minCount: rule.minCount ?? 2, rounds: rule.rounds ?? 0 }];
            const val = parseInt($(this).val(), 10);
            const sanitized = Number.isInteger(val) && val >= 0 ? val : 0;
            if (rule.tiers[tierIdx]) {
                rule.tiers[tierIdx].rounds = sanitized;
            }
            if (tierIdx === 0) rule.rounds = sanitized;
            updateItemPreview($item, index);
            saveSettingsDebounced();
        }
    });

    // 添加阶梯条件
    $list.on('click', '.dc-add-repeat-tier', function (e) {
        e.stopPropagation();
        const $item = $(this).closest('.dc-repeat-item');
        const index = Number($item.attr('data-index'));
        const rule = settings.repeatRules[index];
        if (rule) {
            if (!Array.isArray(rule.tiers)) rule.tiers = [{ minCount: rule.minCount ?? 2, rounds: rule.rounds ?? 0 }];
            const lastTier = rule.tiers[rule.tiers.length - 1];
            const nextMin = (lastTier?.minCount ?? 2) + 1;
            const nextRounds = (lastTier?.rounds ?? 0) === 0 ? 2 : (lastTier?.rounds ?? 2) + 1;
            rule.tiers.push({ minCount: nextMin, rounds: nextRounds });
            renderRuleTiers($item, rule);
            updateItemPreview($item, index);
            saveSettingsDebounced();
        }
    });

    // 删除阶梯条件
    $list.on('click', '.dc-del-repeat-tier', function (e) {
        e.stopPropagation();
        if ($(this).hasClass('dc-disabled')) return;
        const $item = $(this).closest('.dc-repeat-item');
        const index = Number($item.attr('data-index'));
        const tierIdx = Number($(this).closest('.dc-repeat-tier-row').attr('data-tier-index'));
        const rule = settings.repeatRules[index];
        if (rule && Array.isArray(rule.tiers) && rule.tiers.length > 1) {
            rule.tiers.splice(tierIdx, 1);
            rule.minCount = rule.tiers[0].minCount;
            rule.rounds = rule.tiers[0].rounds;
            renderRuleTiers($item, rule);
            updateItemPreview($item, index);
            saveSettingsDebounced();
        }
    });

    // 注入阶梯频次阈值输入
    $list.on('input', '.dc-repeat-inject-min-count', function () {
        const $item = $(this).closest('.dc-repeat-item');
        const index = Number($item.attr('data-index'));
        const tierIdx = Number($(this).closest('.dc-repeat-inject-tier-row').attr('data-tier-index'));
        const rule = settings.repeatRules[index];
        if (rule && Array.isArray(rule.injectTiers) && rule.injectTiers[tierIdx]) {
            const val = parseInt($(this).val(), 10);
            rule.injectTiers[tierIdx].minCount = Number.isInteger(val) && val >= 1 ? val : 2;
            updateItemPreview($item, index);
            saveSettingsDebounced();
        }
    });

    // 注入阶梯最近轮数输入
    $list.on('input', '.dc-repeat-inject-rounds', function () {
        const $item = $(this).closest('.dc-repeat-item');
        const index = Number($item.attr('data-index'));
        const tierIdx = Number($(this).closest('.dc-repeat-inject-tier-row').attr('data-tier-index'));
        const rule = settings.repeatRules[index];
        if (rule && Array.isArray(rule.injectTiers) && rule.injectTiers[tierIdx]) {
            const val = parseInt($(this).val(), 10);
            rule.injectTiers[tierIdx].rounds = Number.isInteger(val) && val >= 1 ? val : 1;
            updateItemPreview($item, index);
            saveSettingsDebounced();
        }
    });

    // 添加注入阶梯条件
    $list.on('click', '.dc-add-repeat-inject-tier', function (e) {
        e.stopPropagation();
        const $item = $(this).closest('.dc-repeat-item');
        const index = Number($item.attr('data-index'));
        const rule = settings.repeatRules[index];
        if (rule) {
            if (!Array.isArray(rule.injectTiers)) rule.injectTiers = [];
            if (rule.injectTiers.length === 0) {
                rule.injectTiers.push({ minCount: 2, rounds: 1 });
            } else {
                const lastTier = rule.injectTiers[rule.injectTiers.length - 1];
                const nextMin = sanitizePositiveInt(lastTier?.minCount, 2) + 1;
                const nextRounds = sanitizePositiveInt(lastTier?.rounds, 1) + 1;
                rule.injectTiers.push({ minCount: nextMin, rounds: nextRounds });
            }
            renderRuleInjectTiers($item, rule);
            updateItemPreview($item, index);
            saveSettingsDebounced();
        }
    });

    // 删除注入阶梯条件（允许删空）
    $list.on('click', '.dc-del-repeat-inject-tier', function (e) {
        e.stopPropagation();
        const $item = $(this).closest('.dc-repeat-item');
        const index = Number($item.attr('data-index'));
        const tierIdx = Number($(this).closest('.dc-repeat-inject-tier-row').attr('data-tier-index'));
        const rule = settings.repeatRules[index];
        if (rule && Array.isArray(rule.injectTiers)) {
            rule.injectTiers.splice(tierIdx, 1);
            renderRuleInjectTiers($item, rule);
            updateItemPreview($item, index);
            saveSettingsDebounced();
        }
    });

    // 计数方式选择
    $list.on('change', '.dc-repeat-mode', function () {
        const $item = $(this).closest('.dc-repeat-item');
        const index = Number($item.attr('data-index'));
        if (settings.repeatRules[index]) {
            settings.repeatRules[index].mode = $(this).val() === 'merged' ? 'merged' : 'individual';
            updateItemPreview($item, index);
            saveSettingsDebounced();
        }
    });

    // 删除规则
    $list.on('click', '.dc-del-repeat', function (e) {
        e.stopPropagation();
        const index = Number($(this).closest('.dc-repeat-item').attr('data-index'));
        if (settings.repeatRules.length <= 1) {
            settings.repeatRules = [{
                find: '',
                tiers: [{ minCount: 2, rounds: 0 }],
                minCount: 2,
                rounds: 0,
                injectTiers: [],
                mode: 'individual',
                tag: '',
                injectTag: '',
            }];
            renderRepeatRules();
            saveSettingsDebounced();
            syncExpandedItemsToStorage('repeat');
            return;
        }
        settings.repeatRules.splice(index, 1);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('repeat');
        renderRepeatRules();
    });

    // 置顶规则
    $list.on('click', '.dc-move-top-repeat', function (e) {
        e.stopPropagation();
        const index = Number($(this).closest('.dc-repeat-item').attr('data-index'));
        if (index <= 0 || !settings.repeatRules[index]) return;
        const [rule] = settings.repeatRules.splice(index, 1);
        settings.repeatRules.unshift(rule);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('repeat');
        renderRepeatRules();
    });

    // 上移规则
    $list.on('click', '.dc-move-up-repeat', function (e) {
        e.stopPropagation();
        const index = Number($(this).closest('.dc-repeat-item').attr('data-index'));
        if (index <= 0 || !settings.repeatRules[index]) return;
        [settings.repeatRules[index - 1], settings.repeatRules[index]] = [settings.repeatRules[index], settings.repeatRules[index - 1]];
        saveSettingsDebounced();
        syncExpandedItemsToStorage('repeat');
        renderRepeatRules();
    });

    // 下移规则
    $list.on('click', '.dc-move-down-repeat', function (e) {
        e.stopPropagation();
        const index = Number($(this).closest('.dc-repeat-item').attr('data-index'));
        if (index < 0 || index >= settings.repeatRules.length - 1 || !settings.repeatRules[index]) return;
        [settings.repeatRules[index + 1], settings.repeatRules[index]] = [settings.repeatRules[index], settings.repeatRules[index + 1]];
        saveSettingsDebounced();
        syncExpandedItemsToStorage('repeat');
        renderRepeatRules();
    });

    // 新增规则
    $('#decliche_add_repeat').on('click', function () {
        if (!Array.isArray(settings.repeatRules)) settings.repeatRules = [];
        const newRule = {
            find: '',
            tiers: [{ minCount: 2, rounds: 0 }],
            minCount: 2,
            rounds: 0,
            injectTiers: [],
            mode: 'individual',
            tag: '',
            injectTag: '',
        };
        settings.repeatRules.push(newRule);
        expandedRepeatRules.add(newRule);
        saveSettingsDebounced();
        syncExpandedItemsToStorage('repeat');
        renderRepeatRules();
        // 自动滚动到新规则
        const $list = $('#decliche_repeat_list');
        const $lastItem = $list.children('.dc-repeat-item').last();
        if ($lastItem.length) {
            $lastItem[0].scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
    });
}

// ===========================================================================
// 设置 UI — 加载与绑定
// ===========================================================================

function updateSmartConditionPreview() {
    const cond = String($('#decliche_smart_condition').val() || '').trim();
    const $prev = $('#decliche_smart_preview');
    if (!cond) {
        $prev.addClass('dc-hidden');
        return;
    }
    $prev.removeClass('dc-hidden');
    try {
        const testCounts = { 'clichés': 2, 'cliches': 2, 'repeat': 1, 'total': 3 };
        const res = evaluateConditionSafe(cond, testCounts);
        $prev.removeClass('dc-preview-invalid').addClass('dc-preview-valid')
             .text(`✓ 语法合法（示例：clichés=2, repeat=1, total=3 时 => ${res ? '触发' : '静默'}）`);
    } catch (e) {
        $prev.removeClass('dc-preview-valid').addClass('dc-preview-invalid')
             .text(`✗ 语法错误: ${e.message}`);
    }
}

function updateRepeatFieldsVisibility(settings) {
    $('#decliche_repeat_fields').toggleClass('dc-hidden', !settings.repeatEnabled && !settings.repeatInjectEnabled);
    $('#decliche_repeat_inject_sub').toggleClass('dc-hidden', !settings.repeatInjectEnabled);
    $('#decliche_repeat_cache_config').toggleClass('dc-hidden', !settings.repeatInjectEnabled || !settings.repeatInjectCacheMode);
}

function loadSettingsUI() {
    const settings = getSettings();
    $('#decliche_enabled').prop('checked', settings.enabled);
    $('#decliche_auto_mode').prop('checked', settings.autoMode);
    $('#decliche_auto_sub').toggleClass('dc-hidden', !settings.autoMode);
    $('#decliche_auto_trigger_mode').val(settings.autoTriggerMode || 'smart');
    $('#decliche_smart_config').toggleClass('dc-hidden', settings.autoTriggerMode === 'always');
    $('#decliche_smart_condition').val(settings.smartCondition || '<clichés> >= 2 || <repeat> >= 2 || (<clichés> + <repeat> >= 3)');
    updateSmartConditionPreview();
    $('#decliche_max_retries').val(settings.maxRetries ?? 0);
    $('#decliche_model').val(settings.model || '');
    $('#decliche_prompt_post_processing').val(settings.promptPostProcessing || 'default');
    $('#decliche_reasoning_effort').val(settings.reasoningEffort || 'default');
    $('#decliche_temperature').val(settings.temperature);
    $('#decliche_top_p').val(settings.topP);
    $('#decliche_max_tokens').val(settings.maxTokens);
    $('#decliche_extract_enabled').prop('checked', settings.extractEnabled);
    $('#decliche_extract_tags').val(settings.extractTags || '');
    $('#decliche_exclude_enabled').prop('checked', settings.excludeEnabled);
    $('#decliche_exclude_tags').val(settings.excludeTags || '');
    $('#decliche_purge_enabled').prop('checked', settings.purgeEnabled);
    $('#decliche_regex_enabled').prop('checked', settings.regexEnabled);
    $('#decliche_repeat_enabled').prop('checked', settings.repeatEnabled);
    $('#decliche_repeat_tag').val(settings.repeatTag || 'repeat');
    $('#decliche_repeat_inject_enabled').prop('checked', Boolean(settings.repeatInjectEnabled));
    $('#decliche_repeat_inject_tag').val(settings.repeatInjectTag || '');
    $('#decliche_repeat_inject_cache_mode').prop('checked', Boolean(settings.repeatInjectCacheMode));
    $('#decliche_repeat_cache_regex_rounds').val(settings.repeatInjectCacheRegexRounds ?? 2);
    $('#decliche_repeat_cache_template').val(
        typeof settings.repeatInjectCacheTemplate === 'string'
            ? settings.repeatInjectCacheTemplate
            : DEFAULT_CACHE_TEMPLATE,
    );
    $('#decliche_cache_words_preview').addClass('dc-hidden').text('');
    $('#decliche_prev_mes_rounds').val(settings.prevMesRounds ?? 0);
    $('#decliche_extract_tags').closest('.dc-field').toggleClass('dc-hidden', !settings.extractEnabled);
    $('#decliche_exclude_tags').closest('.dc-field').toggleClass('dc-hidden', !settings.excludeEnabled);
    $('#decliche_purge_fields').toggleClass('dc-hidden', !settings.purgeEnabled);
    $('#decliche_regex_fields').toggleClass('dc-hidden', !settings.regexEnabled);
    updateRepeatFieldsVisibility(settings);
    // 自动翻译 UI 状态填充
    $('#decliche_translate_enabled').prop('checked', Boolean(settings.translateEnabled));
    $('#decliche_translate_auto_mode').prop('checked', Boolean(settings.translateAutoMode));
    $('#decliche_translate_model').val(settings.translateModel || '');
    $('#decliche_translate_prompt_post_processing').val(settings.translatePromptPostProcessing || 'inherit');
    $('#decliche_translate_reasoning_effort').val(settings.translateReasoningEffort || 'inherit');
    $('#decliche_translate_temperature').val(settings.translateTemperature ?? '');
    $('#decliche_translate_top_p').val(settings.translateTopP ?? '');
    $('#decliche_translate_max_tokens').val(settings.translateMaxTokens ?? '');
    $('#decliche_translate_extract_enabled').prop('checked', Boolean(settings.translateExtractEnabled));
    $('#decliche_translate_extract_tags').val(settings.translateExtractTags || '');
    $('#decliche_translate_exclude_enabled').prop('checked', Boolean(settings.translateExcludeEnabled));
    $('#decliche_translate_exclude_tags').val(settings.translateExcludeTags || '');
    $('#decliche_translate_purge_enabled').prop('checked', Boolean(settings.translatePurgeEnabled));
    $('#decliche_translate_extract_tags').closest('.dc-field').toggleClass('dc-hidden', !settings.translateExtractEnabled);
    $('#decliche_translate_exclude_tags').closest('.dc-field').toggleClass('dc-hidden', !settings.translateExcludeEnabled);
    $('#decliche_translate_purge_fields').toggleClass('dc-hidden', !settings.translatePurgeEnabled);
    $('#decliche_translate_insert_position').val(settings.translateInsertPosition || 'after');
    $('#decliche_translate_insert_anchor').val(settings.translateInsertAnchor ?? '</story>');
    $('#decliche_translate_anchor_field').toggleClass('dc-hidden', settings.translateInsertPosition === 'end');
    $('#decliche_translate_wrap_tag').val(settings.translateWrapTag ?? 'zh');
    $('#decliche_translate_strip_tags').val(settings.translateStripTags ?? '');
    $('#decliche_translate_prev_mes_rounds').val(settings.translatePrevMesRounds ?? 1);
    renderPurgeRules();
    renderTranslatePurgeRules();
    renderRegexRules();
    renderRepeatRules();
    populateProfiles();
    renderPromptDesigner();
    renderTranslatePresetBar();
    renderTranslatePromptDesigner();
    refreshBackupInfo();
}

function bindTabs() {
    $('#decliche_settings').on('click', '.dc-tab', function () {
        const tab = $(this).attr('data-tab');
        setActiveTab(tab, true);
    });
}

function bindSettingsEvents() {
    const settings = getSettings();

    bindTabs();

    // 最外层抽屉展开/折叠状态记忆
    $('#decliche_settings > .inline-drawer > .inline-drawer-toggle').on('click', function () {
        if (isRestoringDrawer) return;
        const $icon = $(this).find('.inline-drawer-icon');
        setTimeout(() => {
            const isOpen = $icon.hasClass('up') || !$icon.hasClass('down');
            uiState.drawerOpen = isOpen;
            saveUIState();
        }, 0);
    });

    // 卡片头部折叠/展开
    $('#decliche_settings').on('click', '.dc-card-head', function (e) {
        if ($(e.target).closest('input, select, textarea, button, .dc-switch, .dc-help, a, .dc-btn').length) {
            return;
        }
        const $card = $(this).closest('.dc-collapsible-card');
        const isCollapsed = $card.toggleClass('dc-card-collapsed').hasClass('dc-card-collapsed');
        const cardId = $card.attr('data-card-id');
        if (cardId) {
            uiState.cards[cardId] = !isCollapsed;
            saveUIState();
        }
    });

    $('#decliche_enabled').on('change', function () {
        settings.enabled = $(this).prop('checked');
        saveSettingsDebounced();
        addButtonsToAllMessages();
    });

    $('#decliche_auto_mode').on('change', function () {
        settings.autoMode = $(this).prop('checked');
        $('#decliche_auto_sub').toggleClass('dc-hidden', !settings.autoMode);
        saveSettingsDebounced();
    });

    $('#decliche_auto_trigger_mode').on('change', function () {
        settings.autoTriggerMode = $(this).val() === 'always' ? 'always' : 'smart';
        $('#decliche_smart_config').toggleClass('dc-hidden', settings.autoTriggerMode === 'always');
        saveSettingsDebounced();
    });

    $('#decliche_smart_preset').on('change', function () {
        const val = $(this).val();
        if (val) {
            $('#decliche_smart_condition').val(val);
            settings.smartCondition = val;
            updateSmartConditionPreview();
            saveSettingsDebounced();
            $(this).val('');
        }
    });

    $('#decliche_smart_condition').on('input', function () {
        settings.smartCondition = String($(this).val());
        updateSmartConditionPreview();
        saveSettingsDebounced();
    });

    $('#decliche_max_retries').on('input', function () {
        const val = parseInt($(this).val(), 10);
        settings.maxRetries = Number.isInteger(val) && val >= 0 ? Math.min(val, 10) : 0;
        saveSettingsDebounced();
    });

    $('#decliche_profile').on('change', function () {
        settings.profileId = String($(this).val() || '');
        saveSettingsDebounced();
    });

    $('#decliche_refresh_profiles').on('click', function () {
        populateProfiles();
        toastr.info('已刷新连接配置列表。', LOG);
    });

    $('#decliche_model').on('input', function () {
        settings.model = String($(this).val());
        saveSettingsDebounced();
    });

    $('#decliche_prompt_post_processing').on('change', function () {
        settings.promptPostProcessing = String($(this).val() || 'default');
        saveSettingsDebounced();
    });

    $('#decliche_reasoning_effort').on('change', function () {
        settings.reasoningEffort = String($(this).val() || 'default');
        saveSettingsDebounced();
    });

    $('#decliche_fetch_models').on('click', async function () {
        if (!settings.profileId) {
            toastr.error('请先选择一个连接配置。', LOG);
            return;
        }
        const $btn = $(this);
        $btn.find('i').addClass('fa-spin');
        try {
            const models = await fetchModelsForProfile(settings.profileId);
            const $dl = $('#decliche_model_list');
            $dl.empty();
            models.forEach((m) => $dl.append($('<option>', { value: m })));
            toastr.success(`获取到 ${models.length} 个模型，点击输入框即可选择。`, LOG);
        } catch (error) {
            console.error(`${LOG} 拉取模型失败:`, error);
            toastr.error(`拉取模型失败: ${error.message}`, LOG);
        } finally {
            $btn.find('i').removeClass('fa-spin');
        }
    });

    $('#decliche_temperature').on('input', function () {
        settings.temperature = parseFloat($(this).val());
        saveSettingsDebounced();
    });

    $('#decliche_top_p').on('input', function () {
        settings.topP = parseFloat($(this).val());
        saveSettingsDebounced();
    });

    $('#decliche_max_tokens').on('input', function () {
        settings.maxTokens = parseInt($(this).val(), 10);
        saveSettingsDebounced();
    });

    $('#decliche_extract_enabled').on('change', function () {
        settings.extractEnabled = $(this).prop('checked');
        $('#decliche_extract_tags').closest('.dc-field').toggleClass('dc-hidden', !settings.extractEnabled);
        saveSettingsDebounced();
    });

    $('#decliche_extract_tags').on('input', function () {
        settings.extractTags = String($(this).val());
        saveSettingsDebounced();
    });

    $('#decliche_exclude_enabled').on('change', function () {
        settings.excludeEnabled = $(this).prop('checked');
        $('#decliche_exclude_tags').closest('.dc-field').toggleClass('dc-hidden', !settings.excludeEnabled);
        saveSettingsDebounced();
    });

    $('#decliche_exclude_tags').on('input', function () {
        settings.excludeTags = String($(this).val());
        saveSettingsDebounced();
    });

    $('#decliche_purge_enabled').on('change', function () {
        settings.purgeEnabled = $(this).prop('checked');
        $('#decliche_purge_fields').toggleClass('dc-hidden', !settings.purgeEnabled);
        saveSettingsDebounced();
    });

    $('#decliche_regex_enabled').on('change', function () {
        settings.regexEnabled = $(this).prop('checked');
        $('#decliche_regex_fields').toggleClass('dc-hidden', !settings.regexEnabled);
        saveSettingsDebounced();
    });

    $('#decliche_repeat_enabled').on('change', function () {
        settings.repeatEnabled = $(this).prop('checked');
        updateRepeatFieldsVisibility(settings);
        saveSettingsDebounced();
    });

    $('#decliche_repeat_tag').on('input', function () {
        settings.repeatTag = String($(this).val());
        saveSettingsDebounced();
    });

    $('#decliche_repeat_inject_enabled').on('change', function () {
        settings.repeatInjectEnabled = $(this).prop('checked');
        updateRepeatFieldsVisibility(settings);
        clearActiveGenMacroSnapshot();
        saveSettingsDebounced();
    });

    $('#decliche_repeat_inject_tag').on('input', function () {
        settings.repeatInjectTag = String($(this).val());
        saveSettingsDebounced();
    });

    $('#decliche_repeat_inject_cache_mode').on('change', function () {
        settings.repeatInjectCacheMode = $(this).prop('checked');
        updateRepeatFieldsVisibility(settings);
        clearActiveGenMacroSnapshot();
        saveSettingsDebounced();
    });

    $('#decliche_repeat_cache_regex_rounds').on('input', function () {
        const val = parseInt($(this).val(), 10);
        settings.repeatInjectCacheRegexRounds = Number.isInteger(val) && val >= 0 ? Math.min(val, 20) : 0;
        clearActiveGenMacroSnapshot();
        saveSettingsDebounced();
    });

    $('#decliche_repeat_cache_template').on('input', function () {
        settings.repeatInjectCacheTemplate = String($(this).val());
        clearActiveGenMacroSnapshot();
        saveSettingsDebounced();
    });

    $('#decliche_copy_cache_macro').on('click', async function () {
        const text = '{{decliche_words}}';
        try {
            if (navigator.clipboard?.writeText) {
                await navigator.clipboard.writeText(text);
            } else {
                const ta = document.createElement('textarea');
                ta.value = text;
                ta.style.position = 'fixed';
                ta.style.opacity = '0';
                document.body.appendChild(ta);
                ta.select();
                document.execCommand('copy');
                ta.remove();
            }
            toastr.success('已复制占位符 {{decliche_words}}。', LOG);
        } catch (error) {
            console.warn(`${LOG} 复制占位符失败:`, error);
            toastr.warning('复制失败，请手动输入 {{decliche_words}}。', LOG);
        }
    });

    $('#decliche_reset_cache_template').on('click', function () {
        settings.repeatInjectCacheTemplate = DEFAULT_CACHE_TEMPLATE;
        $('#decliche_repeat_cache_template').val(DEFAULT_CACHE_TEMPLATE);
        clearActiveGenMacroSnapshot();
        saveSettingsDebounced();
        toastr.info('已恢复默认输出模板。', LOG);
    });

    $('#decliche_preview_cache_words').on('click', function () {
        const $preview = $('#decliche_cache_words_preview');
        const chat = getContext()?.chat;
        if (!settings.enabled || !settings.repeatInjectEnabled || !settings.repeatInjectCacheMode) {
            $preview.removeClass('dc-hidden').text('（未开启扩展 / 主 API 注入 / 缓存优化模式，{{decliche_words}} 当前输出为空字符串）');
            return;
        }
        const computed = buildDeclicheWordsMacroContent(chat, settings);
        const body = computed.text
            ? computed.text
            : '（当前历史 AI 回复未命中任何八股或重复词，{{decliche_words}} 输出为空字符串）';
        $preview.removeClass('dc-hidden').text(body);
    });

    $('#decliche_prev_mes_rounds').on('input', function () {
        const val = parseInt($(this).val(), 10);
        settings.prevMesRounds = Number.isInteger(val) && val >= 0 ? val : 0;
        saveSettingsDebounced();
    });

    // ==================== 自动翻译面板事件绑定 ====================
    $('#decliche_translate_enabled').on('change', function () {
        settings.translateEnabled = $(this).prop('checked');
        saveSettingsDebounced();
        addButtonsToAllMessages();
    });

    $('#decliche_translate_auto_mode').on('change', function () {
        settings.translateAutoMode = $(this).prop('checked');
        saveSettingsDebounced();
    });

    $('#decliche_translate_profile').on('change', function () {
        settings.translateProfileId = String($(this).val() || '');
        saveSettingsDebounced();
    });

    $('#decliche_translate_refresh_profiles').on('click', function () {
        populateProfiles();
        toastr.info('已刷新连接配置列表。', LOG);
    });

    $('#decliche_translate_model').on('input', function () {
        settings.translateModel = String($(this).val());
        saveSettingsDebounced();
    });

    $('#decliche_translate_fetch_models').on('click', async function () {
        const targetProfileId = (settings.translateProfileId || '').trim() || (settings.profileId || '').trim();
        if (!targetProfileId) {
            toastr.error('请先选择翻译连接配置（或在主连接配置中选择一个 Connection Profile）。', LOG);
            return;
        }
        const $btn = $(this);
        $btn.find('i').addClass('fa-spin');
        try {
            const models = await fetchModelsForProfile(targetProfileId);
            const $dl = $('#decliche_translate_model_list');
            $dl.empty();
            models.forEach((m) => $dl.append($('<option>', { value: m })));
            toastr.success(`获取到 ${models.length} 个模型，点击输入框即可选择。`, LOG);
        } catch (error) {
            console.error(`${LOG} 拉取翻译模型失败:`, error);
            toastr.error(`拉取模型失败: ${error.message}`, LOG);
        } finally {
            $btn.find('i').removeClass('fa-spin');
        }
    });

    $('#decliche_translate_prompt_post_processing').on('change', function () {
        settings.translatePromptPostProcessing = String($(this).val() || 'inherit');
        saveSettingsDebounced();
    });

    $('#decliche_translate_reasoning_effort').on('change', function () {
        settings.translateReasoningEffort = String($(this).val() || 'inherit');
        if (settings.translatePresetSyncReasoning) {
            syncActiveTranslatePreset(settings, { syncReasoning: true });
            renderTranslatePresetBar();
        }
        saveSettingsDebounced();
    });

    $('#decliche_translate_temperature').on('input', function () {
        const raw = String($(this).val()).trim();
        if (!raw) {
            settings.translateTemperature = '';
        } else {
            const val = parseFloat(raw);
            settings.translateTemperature = Number.isFinite(val) ? val : '';
        }
        saveSettingsDebounced();
    });

    $('#decliche_translate_top_p').on('input', function () {
        const raw = String($(this).val()).trim();
        if (!raw) {
            settings.translateTopP = '';
        } else {
            const val = parseFloat(raw);
            settings.translateTopP = Number.isFinite(val) ? val : '';
        }
        saveSettingsDebounced();
    });

    $('#decliche_translate_max_tokens').on('input', function () {
        const raw = String($(this).val()).trim();
        if (!raw) {
            settings.translateMaxTokens = '';
        } else {
            const val = parseInt(raw, 10);
            settings.translateMaxTokens = Number.isInteger(val) && val > 0 ? val : '';
        }
        saveSettingsDebounced();
    });

    $('#decliche_translate_extract_enabled').on('change', function () {
        settings.translateExtractEnabled = $(this).prop('checked');
        $('#decliche_translate_extract_tags').closest('.dc-field').toggleClass('dc-hidden', !settings.translateExtractEnabled);
        saveSettingsDebounced();
    });

    $('#decliche_translate_extract_tags').on('input', function () {
        settings.translateExtractTags = String($(this).val());
        saveSettingsDebounced();
    });

    $('#decliche_translate_exclude_enabled').on('change', function () {
        settings.translateExcludeEnabled = $(this).prop('checked');
        $('#decliche_translate_exclude_tags').closest('.dc-field').toggleClass('dc-hidden', !settings.translateExcludeEnabled);
        saveSettingsDebounced();
    });

    $('#decliche_translate_exclude_tags').on('input', function () {
        settings.translateExcludeTags = String($(this).val());
        saveSettingsDebounced();
    });

    $('#decliche_translate_purge_enabled').on('change', function () {
        settings.translatePurgeEnabled = $(this).prop('checked');
        $('#decliche_translate_purge_fields').toggleClass('dc-hidden', !settings.translatePurgeEnabled);
        saveSettingsDebounced();
    });

    $('#decliche_translate_insert_position').on('change', function () {
        const val = String($(this).val());
        settings.translateInsertPosition = ['after', 'before', 'end'].includes(val) ? val : 'after';
        $('#decliche_translate_anchor_field').toggleClass('dc-hidden', settings.translateInsertPosition === 'end');
        saveSettingsDebounced();
    });

    $('#decliche_translate_insert_anchor').on('input', function () {
        settings.translateInsertAnchor = String($(this).val());
        saveSettingsDebounced();
    });

    $('#decliche_translate_wrap_tag').on('input', function () {
        settings.translateWrapTag = String($(this).val());
        saveSettingsDebounced();
    });

    $('#decliche_translate_strip_tags').on('input', function () {
        settings.translateStripTags = String($(this).val());
        saveSettingsDebounced();
    });

    $('#decliche_translate_prev_mes_rounds').on('input', function () {
        const val = parseInt($(this).val(), 10);
        settings.translatePrevMesRounds = Number.isInteger(val) && val >= 0 ? Math.min(val, 20) : 0;
        saveSettingsDebounced();
    });

    bindPurgeEvents();
    bindTranslatePurgeEvents();
    bindRegexEvents();
    bindRepeatEvents();
    bindPromptDesignerEvents();
    bindTranslatePromptDesignerEvents();
    bindConfigIOEvents();
}

// ===========================================================================
// 设置 UI — 配置导入 / 导出 / 恢复
// ===========================================================================

// 刷新"恢复上次导出"按钮的可用态 + 备份时间提示。
function refreshBackupInfo() {
    const settings = getSettings();
    const has = settings.lastExport && typeof settings.lastExport === 'object';
    $('#decliche_restore_backup').toggleClass('dc-disabled', !has);
    const $info = $('#decliche_backup_info');
    if (has && settings.lastExport.exportedAt) {
        const t = new Date(settings.lastExport.exportedAt);
        const stamp = isNaN(t.getTime()) ? settings.lastExport.exportedAt : t.toLocaleString();
        $info.text(`上次导出：${stamp}`);
    } else {
        $info.text('尚无导出备份。');
    }
}

function bindConfigIOEvents() {
    const settings = getSettings();

    // 导出：下载 JSON，同时把快照存进扩展设置作为备份。
    $('#decliche_export_config').on('click', function () {
        const obj = buildExportObject(settings);
        settings.lastExport = structuredClone(obj);
        saveSettingsDebounced();
        const stamp = new Date().toISOString().replace(/[:.]/g, '-');
        downloadJson(`decliche-config-${stamp}.json`, obj);
        refreshBackupInfo();
        toastr.success('已导出配置，并已备份到扩展设置。', LOG);
    });

    // 导入：选择 JSON 文件 → 解析应用 → 刷新整个面板。
    $('#decliche_import_config').on('click', function () {
        $('#decliche_import_file').trigger('click');
    });

    $('#decliche_import_file').on('change', async function () {
        const file = this.files && this.files[0];
        if (!file) return;
        try {
            const text = await file.text();
            const raw = JSON.parse(text);
            const ok = applyImportedConfig(settings, raw);
            if (!ok) {
                toastr.error('文件内容无法识别为去八股配置。', LOG);
                return;
            }
            saveSettingsDebounced();
            syncAllExpandedItemsToStorage();
            loadSettingsUI();
            refreshBackupInfo();
            toastr.success('已导入配置。', LOG);
        } catch (error) {
            console.error(`${LOG} 导入配置失败:`, error);
            toastr.error(`导入失败：${error.message}`, LOG);
        } finally {
            $(this).val('');
        }
    });

    // 恢复到上次导出的备份。
    $('#decliche_restore_backup').on('click', function () {
        if ($(this).hasClass('dc-disabled')) {
            toastr.info('还没有导出过配置，无可恢复的备份。', LOG);
            return;
        }
        const ok = applyImportedConfig(settings, settings.lastExport);
        if (!ok) {
            toastr.error('备份数据已损坏，无法恢复。', LOG);
            return;
        }
        saveSettingsDebounced();
        syncAllExpandedItemsToStorage();
        loadSettingsUI();
        refreshBackupInfo();
        toastr.success('已恢复到上次导出的配置。', LOG);
    });

    // 恢复出厂默认（含提示词），读取 default-config.json。
    $('#decliche_restore_factory').on('click', function () {
        const factory = getFactoryConfig();
        applyImportedConfig(settings, factory);
        saveSettingsDebounced();
        syncAllExpandedItemsToStorage();
        loadSettingsUI();
        refreshBackupInfo();
        toastr.info('已恢复出厂默认配置。', LOG);
    });
}

// ===========================================================================
// 初始化
// ===========================================================================

jQuery(async () => {
    getSettings();

    // 读取真实版本号 + 出厂默认配置（失败不致命，有内置回退）。
    try {
        const mResp = await fetch(`/scripts/extensions/${extensionFolderPath}/manifest.json`, { cache: 'no-cache' });
        if (mResp.ok) {
            const mJson = await mResp.json();
            if (mJson?.version) manifestVersion = String(mJson.version);
        }
    } catch (error) {
        console.warn(`${LOG} 读取 manifest 版本失败。`, error);
    }
    await loadFactoryConfig();

    try {
        const settingsHtml = await renderExtensionTemplateAsync(extensionFolderPath, 'settings');
        $('#extensions_settings').append(settingsHtml);
    } catch (error) {
        console.error(`${LOG} 加载设置面板失败:`, error);
        return;
    }

    // 事件绑定与 UI 填充相互独立：即便填充出错也不能影响按钮可用。
    try {
        bindSettingsEvents();
    } catch (error) {
        console.error(`${LOG} 绑定设置事件失败:`, error);
    }
    try {
        loadUIState();
        applyUIState();
    } catch (error) {
        console.error(`${LOG} 恢复 UI 折叠状态失败:`, error);
    }
    try {
        loadSettingsUI();
    } catch (error) {
        console.error(`${LOG} 填充设置 UI 失败:`, error);
    }

    // 事件委托绑定消息按钮点击
    document.addEventListener('click', onButtonClick, true);
    registerDeclicheWordsMacro();

    eventSource.makeFirst(event_types.MESSAGE_RECEIVED, onMessageReceived);
    eventSource.on(event_types.CHARACTER_MESSAGE_RENDERED, onCharacterMessageRendered);
    eventSource.on(event_types.CHAT_CHANGED, () => {
        pendingAutoMessageIds.clear();
        pendingTranslations.clear();
        clearActiveGenMacroSnapshot();
        addButtonsToAllMessages();
    });
    if (event_types.GENERATION_ENDED) {
        eventSource.on(event_types.GENERATION_ENDED, clearActiveGenMacroSnapshot);
    }
    if (event_types.GENERATION_STOPPED) {
        eventSource.on(event_types.GENERATION_STOPPED, clearActiveGenMacroSnapshot);
    }
    eventSource.on(event_types.MORE_MESSAGES_LOADED, () => addButtonsToAllMessages());

    // 首次为已存在的消息补按钮
    setTimeout(() => addButtonsToAllMessages(), 800);

    console.log(`${LOG} 扩展已加载。`);
});
