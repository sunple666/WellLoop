import type { ActionVersion, HealthContent, Topic } from '@wellloop/contracts/types';

const SOURCE = {
  title: 'WHO Guidelines on Physical Activity and Sedentary Behaviour',
  url: 'https://www.who.int/publications/i/item/9789240015128',
};

const REVIEWED_AT = '2026-12-01T00:00:00.000Z';
const EFFECTIVE_AT = '2026-12-01T00:00:00.000Z';

export const SEED_TOPICS: Topic[] = [
  { code: 'reduce_sedentary', title: '减少久坐' },
  { code: 'regular_breaks', title: '规律休息' },
  { code: 'bedtime_prep', title: '睡前准备' },
];

function action(
  actionId: string,
  topicCode: string,
  title: string,
  durationMinutes: number,
  conditions: string[],
  equivalenceGroup: string,
): ActionVersion {
  return {
    actionId,
    actionVersion: 1,
    topicCode,
    title,
    durationMinutes,
    conditions,
    source: SOURCE,
    reviewStatus: 'approved',
    reviewedAt: REVIEWED_AT,
    effectiveAt: EFFECTIVE_AT,
    equivalenceGroup,
  };
}

export const SEED_ACTIONS: ActionVersion[] = [
  action('stand_desk_2m', 'reduce_sedentary', '桌边站立一会儿', 2, ['桌面', '课间'], 'sedentary_2m'),
  action('walk_hall_5m', 'reduce_sedentary', '午后走一小圈', 5, ['午休', '通勤'], 'sedentary_5m'),
  action('shoulder_2m', 'reduce_sedentary', '轻柔活动肩颈', 2, ['桌面', '睡前'], 'sedentary_2m'),
  action('stretch_3m', 'reduce_sedentary', '起身做三次伸展', 3, ['桌面', '课间'], 'sedentary_3m'),
  action('eye_break_1m', 'regular_breaks', '看向远处放松眼睛', 1, ['桌面', '课间'], 'break_1m'),
  action('water_break_2m', 'regular_breaks', '起身接一杯水', 2, ['桌面', '课间'], 'break_2m'),
  action('breath_3m', 'regular_breaks', '做三次缓慢深呼吸', 3, ['桌面', '通勤'], 'break_3m'),
  action('walk_break_5m', 'regular_breaks', '离开座位走五分钟', 5, ['午休', '课间'], 'break_5m'),
  action('screen_off_2m', 'bedtime_prep', '睡前两分钟放下屏幕', 2, ['睡前'], 'bedtime_2m'),
  action('shoulder_bed_3m', 'bedtime_prep', '睡前轻柔活动肩颈', 3, ['睡前'], 'bedtime_3m'),
  action('breath_bed_5m', 'bedtime_prep', '睡前做五分钟慢呼吸', 5, ['睡前'], 'bedtime_5m'),
  action('tidy_bed_3m', 'bedtime_prep', '整理床铺和桌面', 3, ['睡前'], 'bedtime_3m'),
];

const movement = { title: 'NHS · 日常活动与久坐', url: 'https://www.nhs.uk/live-well/exercise/exercise-health-benefits/' };
const breaks = { title: '英国 HSE · 屏幕工作与休息安排', url: 'https://www.hse.gov.uk/Msd/dse/work-routine.htm' };
const night = { title: '美国 NHLBI · 健康睡眠习惯', url: 'https://www.nhlbi.nih.gov/health/sleep-deprivation/healthy-sleep-habits' };
const sleep = { title: '美国 CDC · 睡眠与日常习惯', url: 'https://www.cdc.gov/sleep/about/index.html' };

function article(
  id: string, topicCode: string, source: HealthContent['source'],
  title: string, intro: string, context: string, example: string, action: string, version = 1,
): HealthContent {
  return {
    id, version, topicCode, source, title,
    body: [intro, context, example, action].join('\n\n'),
    reviewedAt: '2026-12-26T00:00:00.000Z', reviewStatus: 'approved',
  };
}

export const SEED_HEALTH_CONTENT: HealthContent[] = [
  article('hc_sedentary', 'reduce_sedentary', movement,
    '运动过了，还要留意久坐吗？',
    '晚上的跑步和白天的起身，解决的是两个不同的问题。',
    '一天里，运动量和连续坐着的时间可以同时很长。即使达到了每周活动目标，长时间坐着仍然值得留意。回想一天中最少离开座位的时段，比只看运动打卡更容易发现机会。',
    '例如，上午连着上两节课，午后又坐在图书馆，晚上才去操场。可以照常跑步，再把两节课之间的几分钟留给走动。这样做不用挤占晚上的安排。',
    '下次一节课或一次会议结束时，先离开座位走一小圈，再开始下一件事。', 2),
  article('hc_sedentary_commute', 'reduce_sedentary', movement,
    '把散步放进每天经过的路',
    '从一段熟悉的路开始，日常出行也能积累活动量。',
    '步行是把身体活动融入日常的一种方式。选路线时，除了距离，还可以考虑路面、交通和手上要带的东西。适合每天走的路往往就在两个固定地点之间。',
    '同样是去食堂，赶课时走近路，时间宽裕时沿操场多走一段。两条路线都通向同一地点，就不必为了散步再专门出门。',
    '选出明天会走的一段路，给它准备一条安全、稍远的备选路线。'),
  article('hc_sedentary_evening', 'reduce_sedentary', movement,
    '下班之后，哪些时间还坐着？',
    '通勤、吃饭和追剧接在一起，休闲时间也可能很少走动。',
    '看电视、用电脑和坐车都可能占据较长的静坐时间。把视线从办公桌移到整个晚上，会发现一些容易忽略的连续时段。',
    '例如，从地铁坐到家，吃完饭接着看两集剧。可以保留喜欢的节目，在片尾起身收拾茶杯，或和家人到楼下走走。根据当天体力选择即可。',
    '关掉一次自动连播，利用片尾的空当活动一下，再决定是否继续。'),
  article('hc_sedentary_phone', 'reduce_sedentary', breaks,
    '哪些电话适合离开座位接？',
    '把不用看资料的通话，变成一次自然的姿势切换。',
    '屏幕工作中有些任务可以暂时离开显示器完成。英国 HSE 把打电话列为一种任务切换的例子，也建议利用间歇变换姿势、走动。',
    '核对表格时需要留在电脑前，和同学商量分工时则可能只需要听和说。先判断是否需要记笔记，再决定在安静、安全的地方站一会儿，或坐着换个姿势。',
    '下次接到不需要看屏幕的电话，试试离开桌面，通话结束后再回来。'),
  article('hc_breaks', 'regular_breaks', breaks,
    '休息一定要等到午休吗？',
    '把几个短暂停顿分散在屏幕工作中，忙碌时也能留出空当。',
    '屏幕工作的节奏随任务而变。英国 HSE 建议安排较短、较频繁的间歇，具体时间取决于工作内容。可以先找自然停顿，再考虑是否需要定时提醒。',
    '写报告时，一段文字刚收尾就是一个停顿。保存文件，离开屏幕，等回来再检查措辞。如果任务中间不便停下，可以把休息安排在交接点。',
    '给下一段学习选一个明确的结束信号，例如完成一道题后，离开屏幕接杯水。', 2),
  article('hc_breaks_change', 'regular_breaks', breaks,
    '换了个窗口，算休息了吗？',
    '从电脑切到手机，眼睛和坐姿可能还在做相同的事。',
    '离开屏幕工作时，可以换成一件对视线和姿势要求不同的事。如果只是切换应用，注意的内容虽然变了，身体仍可能保持原来的姿势。',
    '刚结束视频会议，先用纸笔列出接下来要做的事，再回电脑发消息。也可以站起来整理书架，让手和身体换个动作。',
    '下次准备拿手机放松时，先选一件不需要屏幕的小事。'),
  article('hc_breaks_prompt', 'regular_breaks', breaks,
    '提醒总在专注时响起怎么办？',
    '先看看任务在哪里自然停下，再决定提醒应该放在哪儿。',
    '定时工具可以帮助记得休息，但同一间隔未必适合每类工作。能够自己选择休息时机时，可以把提醒放到更容易回应的位置。',
    '如果每次提示响起都在上课，反复按掉提示并不能创造空闲。看看课间、交作业之后或下一场会议之前，哪个时段更容易暂时离开座位。',
    '记下今天一次被忽略的提醒，找出离它最近的自然停顿。'),
  article('hc_breaks_space', 'regular_breaks', breaks,
    '没有地方散步，也能换个姿势',
    '在图书馆或共享工位，短暂停顿也可以很安静。',
    '屏幕工作间隙可以起身、走动或改变姿势。选择动作时，可以根据身边空间和自己的活动能力来决定，不需要每次都离开房间。',
    '桌边宽敞时，可以在座位旁站一会儿。空间有限或不方便站立时，可以放下鼠标，转移视线，调整到更舒适的坐姿。动作以舒适为限。',
    '下一次保存文档后，放开键盘和鼠标，给自己一个换姿势的空当。'),
  article('hc_bedtime', 'bedtime_prep', night,
    '给睡前留一段安静时间',
    '把关屏和上床分成两步，让忙碌的一天慢慢收尾。',
    '临睡前的强光可能向身体传递保持清醒的信号。美国国家心肺血液研究所建议睡前留出安静的时间，减少明亮屏幕和剧烈活动。',
    '如果你习惯用手机设闹钟，可以提前设好，再把充电线移到伸手够不到的地方。接下来整理明天的书包，或者在柔和的灯光下翻几页纸质书。',
    '今晚设好闹钟后，试着把手机留在桌上，再去洗漱。', 2),
  article('hc_bedtime_caffeine', 'bedtime_prep', night,
    '下午那杯咖啡，晚上还有影响吗？',
    '咖啡因的作用可能持续数小时，先从最后一杯的时间看起。',
    '咖啡因有提神作用，来源也包括茶、含咖啡因的汽水和巧克力。美国国家心肺血液研究所指出，其作用可能持续到八小时。个人感受会有差异。',
    '如果晚上不容易安静下来，可以先回忆下午喝过什么。尝试把较晚的一杯移到早些时候，或改为不含咖啡因的饮品。一次只改一件事，更容易描述自己的体验。',
    '今天记下最后一次含咖啡因饮品的时间，睡前再回想一下。'),
  article('hc_bedtime_room', 'bedtime_prep', sleep,
    '睡前，看看房间里的光和声音',
    '从最容易调整的一处开始，让卧室更安静、舒适。',
    '安静、放松且温度偏凉的环境有助于形成良好的睡眠习惯。睡前可以环顾房间，留意持续闪烁的屏幕、视频声音和让自己觉得闷热的地方。',
    '在宿舍里，先处理自己能控制的部分，例如关闭自动播放，调暗桌灯，和室友约好夜间使用耳机的时间。共同空间里的改变可以从一件小事开始。',
    '躺下前停一会儿，找到并关掉一个不需要的声音或光源。'),
  article('hc_bedtime_weekend', 'bedtime_prep', night,
    '周末和工作日，作息怎么衔接？',
    '留意两天的起床时间差，给周一早晨少一点突然的变化。',
    '规律的上床和起床时间有助于维持睡眠节律。周末很晚入睡、又很晚起床，可能让身体的作息节奏发生变化。安排时间时也要给睡眠留够空间。',
    '如果周日夜里总想再看一集，可以先从结束娱乐的时间入手。把周一要准备的东西提前收好，给自己留下与平日接近的睡前流程。',
    '对照周末和平日的时间表，选一件两边都能在相近时间完成的睡前小事。'),
];
