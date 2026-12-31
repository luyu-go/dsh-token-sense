/** Token-free, deterministic task-duration heuristics. */

const FILE_RE = /(?:@?[\w.-]+[\\/])*[\w@.-]+\.(?:tsx?|jsx?|mjs|cjs|py|go|rs|java|kt|swift|rb|php|cs|cpp|cc|c|h|hpp|css|scss|sass|less|html|vue|svelte|json|ya?ml|toml|md|mdx|sql|sh|ps1|svg|xml|txt)\b/gi
const LIST_LINE_RE = /^\s*(?:\d+[.)、]|[-*•])\s+\S/gm
const SEQUENCE_RE = /(?:第一|第二|第三|第四|第五|首先|其次)[、，,:：\s]/g

const CATEGORIES = [
  {
    name: 'refactor',
    base: 210,
    pattern: /重构|重写|迁移|升级|替换|改造|移植|\brefactor|\brewrite|\bmigrat(?:e|ion)|\bupgrad(?:e|ing)|\bport(?:ing)?\b/i,
  },
  {
    name: 'build',
    base: 180,
    pattern: /开发|实现|编写|搭建|创建|新增|添加|集成|接入|修改|改动|改成|增加|加上|加个|加一个|扩展|完善|迭代|(?:做|写)(?:一?个)[^，。！？\n]{0,18}(?:插件|脚本|程序|工具|功能|页面|应用|项目|接口|服务|模块|组件|函数|测试)|\bbuild\b|\bimplement|\bdevelop|\bcreate\b|\bwrite (?:a |an |the )?(?:[\w-]+ ){0,4}(?:plugin|script|tool|page|feature|app|module|component)|\badd (?:a |an )?feature\b|\bintegrat(?:e|ion)/i,
  },
  {
    name: 'research',
    base: 60,
    pattern: /调研|研究|评估|分析|比较|调查|探索|选型|\bresearch|\binvestigat|\banaly[sz]e|\bevaluat|\bcompare|\bexplore/i,
  },
  {
    name: 'optimize',
    base: 75,
    pattern: /优化|提速|性能|节省|精简|\bimprove|\boptimi[sz]e|\bperformance\b|\bspeed up\b|\breduce .*tokens?/i,
  },
  {
    name: 'ops',
    base: 30,
    pattern: /部署|发布|上线|运维|安装|配置环境|构建|打包|\bdeploy|\brelease\b|\bpublish|\bconfigure|\binstall|\bbuild\b|\bpackage\b/i,
  },
  {
    name: 'review',
    base: 30,
    pattern: /审查|评审|代码审查|\bcode review\b|\breview\b|\baudit\b|安全检查|安全审计/i,
  },
  {
    name: 'fix',
    base: 60,
    pattern: /修复|排查|调试|解决.*(?:bug|报错|错误|异常|失败|崩溃)|\bbug\b|\bfix\b|\bdebug\b|\btroubleshoot|\btraceback\b|报错|异常|崩溃/i,
  },
  {
    name: 'test',
    base: 25,
    pattern: /测试|验证|回归|覆盖率|\btest(?:s|ing)?\b|\bverify|\bregression\b|\bcoverage\b/i,
  },
  {
    name: 'docs',
    base: 15,
    pattern: /文档|\breadme\b|教程|指南|\bdocumentation\b|\bdocs\b|\btutorial\b|\bguide\b/i,
  },
]

const EXPLAIN_ONLY = /解释|说明|什么是|是什么意思|有什么区别|区别是什么|总结一下|翻译|润色|改写|为什么|怎么理解|\bexplain\b|\bwhat (?:is|does|are)\b|\bdifference between\b|\btranslate\b|\bsummari[sz]e\b|\bproofread\b|\brewrite\b/i
const QUICK_ANSWER = /解释|说明|介绍|讲讲|说说|聊聊|什么是|是什么意思|有什么区别|区别是什么|总结一下|翻译|润色|改写|为什么|怎么理解|含义|出处|赏析|欣赏|朗诵|背诵|默写|诗词|诗歌|对联|谜语|笑话|文案|祝福语|绕口令|请问|\bexplain\b|\bwhat (?:is|does|are)\b|\bdifference between\b|\btranslate\b|\bsummari[sz]e\b|\bproofread\b|\brewrite\b|\bmeaning\b|(?:^|[，。\s])(?:什么|为什么|为何|怎么|如何|哪个|哪些|哪一|哪种|多少|几|谁|哪里|哪儿|何时|什么时候|是否|能否|可不可以|有没有)(?:[^，。！？\n]{0,30})[?？]?|[?？]\s*$/i
const CREATIVE_ACTION = /^(?:(?:请|帮我|麻烦|给我|请你)\s*)?(?:写|作|来|创作|生成|编)[^。.!！?？\n]{0,24}(?:诗|诗词|诗篇|对联|文案|祝福语|绕口令|谜语|笑话|故事|作文)(?:[吧呀啊哈]?[。.!！?？]*$|[，,]\s*(?:关于|主题|要求|字数|风格)[^。！？\n]{0,40}$)/i
const TECHNICAL_SCOPE = /代码|程序|脚本|项目|文件|接口|数据库|报错|异常|函数|变量|算法|架构|模块|插件|\bbug\b|\berror\b|\bcode\b|\bscript\b|\bprogram\b|\bproject\b|\bfile\b|\bapi\b|\bfunction\b|\bclass\b|\bcomponent\b|\bplugin\b|服务器|\bserver\b|前端|\bfrontend\b|后端|\bbackend\b/i
const GREETING = /^(?:(?:hi|hello|hey|ok|thanks?|thank you)\b|(?:你好|您好|嗨|在吗|哈喽|嗨喽|谢谢|好的))[!！。.?\s]*$/iu
const SMALL_TASK = /错别字|拼写|\btypo\b|重命名|\brename\b|格式化|\bformat(?:ting)?\b|缩进|加注释|一行|one[- ]line|小改|small change|quick fix|simple fix|轻微|只要改|仅改|改个名字/i
// A bounded wording/style edit: it names a small visible surface (copy, label,
// color, spacing, title, comment, ...) instead of a feature. This prevents a
// request such as "change the button label" from receiving the 120s `build`
// baseline, while anything wider or verified stays on the larger estimate.
const EDIT_VERB = /修改|调整|改动|改|换|替换|更新|修正|修复|删除|移除|去掉|加上|补上|\b(?:change|edit|update|tweak|adjust|fix|replace|rename)\b/i
const EDIT_SCOPE = /文案|文字|标题|名称|名字|样式|颜色|字体|图标|按钮|间距|提示语|提示文字|措辞|错别字|拼写|注释|缩进|字段名|变量名|路径|链接|显示文本|\b(?:copy|text|label|title|wording|style|color|colour|font|icon|spacing|comment|typo|placeholder)\b/i
const EDIT_ESCALATE = /多文件|多个文件|所有|全部|整个|端到端|测试|验证|接口|数据库|登录|认证|授权|权限|\boauth\b|\bapi\b|\bwebhook\b|\bmock\b|集成|接入|实现|开发|新增功能|完整功能|重构|迁移|\btest(?:s|ing)?\b|\bverify\b|\brefactor\b|\bmigrat|\bintegrat|\bimplement\b|\bfeature\b|end[- ]to[- ]end/i
// A question that explicitly says "answer only / do not act" is still a
// one-response task even when it mentions plugin, token, npm, or multiple
// "and also..." question clauses.
const DIRECT_ANSWER = /^(?:请)?(?:直接)?回答[，,：:。\s]|不(?:要|用|需要|必)?(?:进行)?操作|不要动手|只(?:需)?回答|仅回答|\banswer only\b|\bjust answer\b|\bno (?:action|tools?)\b/i
// Rhetorical/opinion questions such as "不觉得太紧了吗" or "你觉得合理吗"
// ask for an answer, not for tool work, even if they discuss technical terms.
const META_OPINION = /(?:不觉得|你觉得|你认为|难道|是不是).{0,60}(?:太|不够|合理|合适|行不行|对不对|怎么样|有问题|偏高|偏低|过紧|过松).{0,20}(?:吗|嘛|呢|么|[?？])?/i
// An opinion question that also asks for hands-on work is not a quick answer.
const META_ACTION = /(?:帮我|帮忙|请你?|麻烦你?|立即|马上|直接|现在就)[^。！？\n]{0,16}(?:改|修|做|写|实现|开发|添加|新增|创建|搭建|编写|重构|迁移|部署|发布|安装|配置|运行|执行|测试|排查|调试|删除|提交|推送|更新|删除)|(?:^|[，。；！？,;!?\n])\s*(?:你|就|也|再|先)?\s*(?:修改|修复|实现|添加|新增|创建|搭建|编写|重构|迁移|部署|发布|安装|配置|运行|执行|测试|排查|调试|删除|提交|推送|更新|改成|换成|改掉|修掉|去掉|加上|补上)(?:一下|下|它|这个|那个|这|那)?/i
const SIMPLE_ADD = /添加|新增|增加|加上|加个|加一个|配置(?:一?下|个)?|设置(?:一?下|个)?|\badd\b|\binsert\b|\bconfigure\b|\bset up\b|\bcreate\b/i
const COMPLEX_ADD = /数据库|\bdatabase\b|\boauth\b|登录|认证|授权|权限|\bauth(?:entication|orization)?\b|流式|\bstream(?:ing)?\b|并发|\bconcurren(?:cy|t)\b|缓存|\bcach(?:e|ing)\b|定时|\bschedu(?:le|ler)\b|持久化|\bpersist(?:ence|ent)\b|前端|\bfrontend\b|\bui\b|\breact\b|\bvue\b|后端|\bbackend\b|\bserver\b|\bcli\b|桌面|\bdesktop\b|\belectron\b|\bwebhook\b|\bmcp\b|重构|迁移|\brefactor|\bmigrat|\b(?:build|create|implement|develop|write)\b.*\bplugin\b|(?:开发|创建|实现|写).{0,8}(?:插件|plugin)/i
const QUICK_WORDS = /简单|容易|快速|尽快|小改|只要|仅需|轻量|\bquick(?:ly)?\b|\bsimple\b|\btiny\b|\bminimal\b|just a/i
// Tasks that require looking things up: web search / checking an existing
// registry, repo, documentation, or installed state. These cannot be answered
// in 10 seconds; even a short "已经有现成的了吗" question needs query time.
const LOOKUP_SCOPE = /查询|搜索|搜一下|查一下|查查|查找|检索|上网|联网|核实|确认(?:一下)?|\bsearch\b|\blook ?up\b|\bquery\b|\bcheck (?:online|the web|github|npm|registry|docs?)\b|\bweb ?search\b|\bfind out\b|\bverify online\b|\blookup\b/i
const EXISTING_LOOKUP = /(?:有|存在|有没有)(?:没有)?(?:现成|已经|可用|开源|别人做好的).{0,12}(?:工具|插件|方案|实现|库|包|项目)|\b(?:is there|are there|does .* exist|any existing|existing (?:tools?|plugins?|solutions?|packages?|libraries))\b/i
const LARGE_SCOPE = [
  /所有|全部|整个|整套|全量|逐个|每个文件|批量|完整(?:地)?(?:实现|重构|迁移|开发)|\bentire\b|\bfull (?:implementation|refactor|migration|rewrite)/i,
  /\ball (?:files|of)\b|\bevery file\b|\bacross .*files\b/i,
  /端到端|从零|\bbulk\b|end[- ]to[- ]end|\bfrom scratch\b/i,
]
const MULTI_STEP = [
  /(?:^|[，,。;；\s])(?:然后|接着|之后|再(?:去|做|把|运行|执行))/i,
  /并且|同时|还要|另外|此外|以及/,
  /并(?:完成|补上?|测试|验证|改|加|修|更新|提交|推送|安装|运行|执行|部署|实现|优化|排查|调试)/,
  /分别|逐一|逐个/,
  /\bthen\b|\bafter that\b|\bnext\b|\bfinally\b/i,
  /\balso\b|\bas well as\b|\bin addition\b/i,
]
const INTEGRATIONS = [
  /插件|\bplugin\b/i,
  /\bapi\b|集成|接入|\bwebhook\b|\bmcp\b/i,
  /数据库|\bdatabase\b|\boauth\b|认证|授权|权限|登录|\bauth(?:entication|orization)?\b/i,
  /流式|\bstream(?:ing)?\b|并发|\bconcurren(?:cy|t)\b|缓存|\bcach(?:e|ing)\b|定时|\bschedu(?:le|ler)\b|持久化|\bpersist(?:ence|ent)\b/i,
  /前端|\bfrontend\b|\bui\b|\breact\b|\bvue\b|后端|\bbackend\b|\bserver\b|\bcli\b|桌面|\bdesktop\b|\belectron\b/i,
]
const THOROUGH = [
  /详细|全面|深入|彻底|彻底|严谨|严格|\bcomprehensive\b|\bthorough\b|\bin[- ]depth\b|\bdetailed\b/i,
  /健壮|生产级|\bproduction[- ]ready\b|\brobust\b|\bresilien(?:t|ce)\b/i,
  /边界情况|异常处理|\bedge cases?\b|\berror handling\b/i,
]
const UNCERTAINTY = [
  /调研|分析|评估|设计|选型|探索|\bresearch\b|\binvestigat|\banaly[sz]e|\bevaluat|\bdesign\b|\bexplore\b/i,
  /不确定|可能|尽量准确|权衡|\bunclear\b|\bmaybe\b|\bperhaps\b|\btrade[- ]?offs?\b/i,
]
const VERIFY = /测试|验证|确保|回归|覆盖率|\btest(?:s|ing)?\b|\bverify|\bensure\b|\bregression\b|\bcoverage\b|\blint\b|\btypecheck\b/i
// Workloads with an explicit case count or repeated verification are much
// heavier than a generic "add tests" phrase. These only match concrete counts
// or repeated-run wording, so existing short-task baselines stay stable.
const TEST_UNIT_RE = /(\d{1,4})\s*(?:个|条|项|组)?\s*(?:单元测试|测试点|测试用例|回归测试|用例|tests?|test cases?|specs?)/gi
const VERIFY_LOOP_RE = /反复(?:测试|运行|执行|验证|排查|调试|修改)|多次(?:测试|运行|执行|验证|重试)|重跑|再跑一?[遍次]|逐轮(?:测试|验证)|跑完[^，。！？\n]{0,12}(?:再|后又?)(?:跑|测试|验证)|(?:full )?test suite|(?:run|rerun) (?:all |the )?tests again|repeated(?:ly)? (?:test|run|verify|retry)|multiple (?:test )?(?:runs|rounds)|lint[^。\n]{0,12}(?:build|test|typecheck)|build[^。\n]{0,12}(?:test|lint)/gi
const DEBUG_DEPTH_RE = /堆栈|栈跟踪|stack ?trace|日志|\blogs?\b|复现|重现|偶发|定位|根因|race condition|flaky|intermittent|(?:多|几)(?:次|轮)重试|multiple attempts/gi

function count(pattern, text) {
  return [...text.matchAll(pattern)].length
}

function matchesAny(patterns, text) {
  return patterns.filter(pattern => pattern.test(text)).length
}

function clampSeconds(seconds, limits) {
  const clamped = Math.min(limits.maxSeconds, Math.max(limits.minSeconds, seconds))
  return Math.min(limits.maxSeconds, Math.max(limits.minSeconds, Math.round(clamped / 5) * 5))
}

/**
 * Count text/image/file inputs without trusting malformed caller data.
 * @param {unknown} value reported attachment counts.
 */
function normalizeAttachments(value) {
  const number = key => {
    const n = Number(value?.[key])
    return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0
  }
  return { images: number('images'), files: number('files') }
}

/**
 * Estimate how many seconds an agent task should take, without calling a model.
 * The result is deterministic for identical input and limits and is rounded to 5 seconds.
 * @param {{text?: string, attachments?: {images?: number, files?: number}, turn?: number}} input task description.
 * @param {{minSeconds: number, maxSeconds: number}} limits inclusive time bounds.
 * @returns {{seconds: number, confidence: 'low' | 'medium' | 'high', reason: string, category: string}}
 */
export function estimateHeuristic(input, limits) {
  const text = String(input?.text ?? '').slice(0, 20000)
  const length = text.trim().length
  const attachments = normalizeAttachments(input?.attachments)
  if (length === 0 && attachments.images === 0 && attachments.files === 0) {
    return { seconds: clampSeconds(limits.minSeconds, limits), confidence: 'low', reason: 'Heuristic: no usable task text.', category: 'empty' }
  }
  if (length <= 24 && GREETING.test(text.trim())) {
    return { seconds: clampSeconds(15, limits), confidence: 'high', reason: 'Heuristic: greeting or acknowledgement.', category: 'greeting' }
  }

  const categories = CATEGORIES.filter(category => category.pattern.test(text)).sort((a, b) => b.base - a.base)
  const files = new Set([...text.matchAll(FILE_RE)].map(match => match[0].toLowerCase()))
  const listItems = Math.max(count(LIST_LINE_RE, text), count(SEQUENCE_RE, text))
  const largeScope = matchesAny(LARGE_SCOPE, text)
  const multiStep = matchesAny(MULTI_STEP, text)
  const directAnswerRequest = DIRECT_ANSWER.test(text) || (META_OPINION.test(text) && !META_ACTION.test(text))
  const explanationRequest = (EXPLAIN_ONLY.test(text) || QUICK_ANSWER.test(text)) && !META_ACTION.test(text)
  const quickEligible = attachments.images === 0
    && attachments.files === 0
    && files.size === 0
    && listItems < 3
    && length <= 300
    && largeScope === 0
    && (multiStep === 0 || directAnswerRequest)
    && !LOOKUP_SCOPE.test(text)
    && !EXISTING_LOOKUP.test(text)
  const creativeRequest = quickEligible && CREATIVE_ACTION.test(text)
  // These are scope constraints, not predictions: a pure question, explanation,
  // or poem is answered directly in one step, so it gets the shortest time box.
  const quickAnswer = quickEligible && (creativeRequest || directAnswerRequest || (
    explanationRequest && !TECHNICAL_SCOPE.test(text)
  ))
  let category = quickAnswer
    ? (!creativeRequest && EXPLAIN_ONLY.test(text) ? 'explain' : 'answer')
    : (categories[0]?.name ?? 'general')
  let base = quickAnswer ? 10 : (categories[0]?.base ?? 30)
  if (quickAnswer) {
    return { seconds: clampSeconds(10, limits), confidence: 'high', reason: `Heuristic: ${category} quick-answer baseline 10s.`, category }
  }
  // A technical explanation is still a single response, but reading referenced
  // code earns a small amount of headroom over a general one-line answer.
  const technicalExplain = TECHNICAL_SCOPE.test(text) && explanationRequest
  if (technicalExplain) {
    category = 'code-explain'
    base = 30
  }
  if (categories.length > 1) {
    base += Math.min(180, Math.round(categories.slice(1).reduce((sum, item) => sum + item.base * 0.25, 0)))
  }

  const smallTask = SMALL_TASK.test(text) && files.size <= 1 && listItems < 3 && largeScope === 0
  if (smallTask) {
    category = 'small'
    base = Math.min(base, 15)
  }
  // A short, concrete add/configuration request is usually much smaller than a
  // feature build. Keep it near 45s unless it names a complex integration.
  const simpleAdd = !smallTask
    && (category === 'build' || category === 'ops' || category === 'general')
    && SIMPLE_ADD.test(text)
    && !COMPLEX_ADD.test(text)
    && largeScope === 0
    && listItems < 3
    && files.size <= 1
    && matchesAny(MULTI_STEP, text) === 0
    && matchesAny(THOROUGH, text) === 0
  if (simpleAdd) {
    category = 'small-add'
    base = Math.min(base, 25)
  }
  const smallEdit = !smallTask
    && EDIT_VERB.test(text)
    && EDIT_SCOPE.test(text)
    && files.size <= 2
    && listItems < 3
    && largeScope === 0
    && !EDIT_ESCALATE.test(text)
  if (smallEdit) {
    category = 'edit'
    base = Math.min(base, 25)
  }

  let multiplier = 1
  if (length > 160) multiplier *= 1.08
  if (length > 500) multiplier *= 1.1
  if (length > 1200) multiplier *= 1.12
  if (length > 2500) multiplier *= 1.12

  if (categories.length > 1) multiplier *= 1 + Math.min(4, categories.length - 1) * 0.06
  if (multiStep > 0) multiplier *= 1 + Math.min(3, multiStep) * 0.12
  if (largeScope > 0) multiplier *= 1 + Math.min(3, largeScope) * 0.25
  if (!smallTask && !smallEdit && categories.length > 0) {
    const integrations = matchesAny(INTEGRATIONS, text)
    if (integrations > 0) multiplier *= 1 + Math.min(4, integrations) * 0.12
  }
  if (VERIFY.test(text)) multiplier *= 1.15
  const thorough = matchesAny(THOROUGH, text)
  if (thorough > 0) multiplier *= 1 + Math.min(3, thorough) * 0.12
  const uncertainty = matchesAny(UNCERTAINTY, text)
  if (uncertainty > 0) multiplier *= 1 + Math.min(3, uncertainty) * 0.1
  if (QUICK_WORDS.test(text) && !largeScope) multiplier *= 0.8

  let extraSeconds = 0
  if (listItems > 1) extraSeconds += Math.min(120, (listItems - 1) * 12)
  if (files.size > 1) extraSeconds += Math.min(90, (files.size - 1) * 8)
  extraSeconds += Math.min(40, attachments.images * 10)
  extraSeconds += Math.min(20, attachments.files * 5)
  const codeBlocks = Math.min(3, Math.floor(count(/```/g, text) / 2))
  extraSeconds += codeBlocks * 8
  // Explicit test-case counts forecast writing and running many tests.
  let declaredTests = 0
  for (const match of text.matchAll(TEST_UNIT_RE)) {
    const value = Number(match[1])
    if (Number.isFinite(value) && value > 0) declaredTests += Math.min(500, value)
  }
  if (declaredTests > 1) extraSeconds += Math.min(180, (declaredTests - 1) * 4)
  const verifyLoops = count(VERIFY_LOOP_RE, text)
  if (verifyLoops > 0) extraSeconds += Math.min(80, verifyLoops * 15)
  const debugDepth = count(DEBUG_DEPTH_RE, text)
  if (categories.some(item => item.name === 'fix') && debugDepth > 0) {
    extraSeconds += Math.min(60, debugDepth * 10)
  }

  const rawSeconds = base * multiplier + extraSeconds
  if (LOOKUP_SCOPE.test(text) || EXISTING_LOOKUP.test(text)) {
    const lookupBase = category === 'answer' || category === 'explain' ? 30 : base
    const lookupSeconds = Math.max(30, lookupBase, Math.round((lookupBase + extraSeconds) * Math.max(1, multiplier)))
    // Longer multi-source lookups scale up while staying within the task limits.
    return {
      seconds: clampSeconds(lookupSeconds, limits),
      confidence: 'medium',
      reason: `Heuristic: lookup task gets at least 30s instead of a quick-answer box.`,
      category: category === 'answer' || category === 'explain' ? 'research' : category,
    }
  }
  const seconds = clampSeconds(rawSeconds, limits)
  const lowConfidence = category === 'general' || categories.length >= 3 || length > 1600 || uncertainty > 0 || categories.length === 0
  const highConfidence = !lowConfidence && (smallTask || simpleAdd || smallEdit || (categories.length === 1 && length < 400))
  const confidence = lowConfidence ? 'low' : highConfidence ? 'high' : 'medium'
  const reason = `Heuristic: ${category} base ${base}s, multiplier ${multiplier.toFixed(2)}, +${Math.round(extraSeconds)}s adjustments.`
  return { seconds, confidence, reason, category }
}

export { clampSeconds }
