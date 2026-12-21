/**
 * B5 健康信息（任务 B03）。
 * - 主题筛选与审核内容列表；每条显示来源、版本、审核日期和非医疗定位。
 * - 无内容/不可用返回明确空状态与列表入口，不用无来源的 Agent 生成内容替代。
 * - 完整来源详情后置，不伪装可用。
 */
import { useEffect, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { colors, ui } from '../../../components/ui';
import type { Topic, HealthContent } from '@wellloop/contracts/types';
import {
  fetchHealthCatalog,
  isDemoMode,
} from '../../../features/b/api';
import {
  Button,
  Card,
  Screen,
  SourceLine,
  StateLine,
  statusIcon,
} from '../../../features/b/components/ui';

export default function HealthScreen() {
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [topics, setTopics] = useState<Topic[]>([]);
  const [items, setItems] = useState<HealthContent[]>([]);
  const [selectedTopic, setSelectedTopic] = useState<string | null>(null);
  const [detail, setDetail] = useState<HealthContent | null>(null);

  async function load() {
    setLoading(true);
    setError(null);
    try {
      const catalog = await fetchHealthCatalog();
      setTopics(catalog.topics);
      setItems(catalog.items);
    } catch (e) {
      setError(e instanceof Error ? e.message : '健康信息加载失败');
    } finally {
      setLoading(false);
    }
  }

  useEffect(() => {
    let active = true;
    (async () => {
      setLoading(true);
      setError(null);
      try {
        const catalog = await fetchHealthCatalog();
        if (active) {
          setTopics(catalog.topics);
          setItems(catalog.items);
        }
      } catch (e) {
        if (active) setError(e instanceof Error ? e.message : '健康信息加载失败');
      } finally {
        if (active) setLoading(false);
      }
    })();
    return () => { active = false; };
  }, []);

  const visibleItems = selectedTopic
    ? items.filter((item) => item.topicCode === selectedTopic)
    : items;

  return (
    <Screen
      title="按主题浏览"
      subtitle="一般健康信息仅作参考，不构成诊断、用药或治疗建议。"
      demo={isDemoMode()}
      loading={loading}
      error={error}
      onRetry={() => void load()}
    >

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
        {[{code: '', title: '全部'},...topics].map(topic => {
          const selected = (selectedTopic ?? '') === topic.code;
          return <Pressable key={topic.code} accessibilityRole="button" accessibilityState={{selected}}
            onPress={() => { setSelectedTopic(topic.code || null); setDetail(null); }}
            style={{ minHeight: 48, justifyContent: 'center', paddingHorizontal: 12, borderRadius: 24, backgroundColor: selected ? colors.primary : colors.mint }}>
            <Text style={{ fontWeight: '600', color: selected ? '#FFF' : colors.primary }}>{topic.title}</Text>
          </Pressable>;
        })}
      </View>

      {loading || error ? null : visibleItems.length === 0 ? (
        <Card title="暂无审核内容">
          <StateLine
            tone="info"
            icon={statusIcon.empty}
            text="这里暂时没有审核通过的内容，可以看看其他主题。"
          />
          <Button label="返回全部主题" variant="secondary" onPress={() => setSelectedTopic(null)} />
        </Card>
      ) : (
        visibleItems.map((item) => (
          <Card key={item.id}>
            <Text style={{ color: colors.accent, fontWeight: '700' }}>{topics.find(topic => topic.code === item.topicCode)?.title}</Text>
            <Text style={ui.section}>{item.title}</Text>
            {detail?.id === item.id && <Text style={[ui.copy, {color: colors.text}]}>{item.body}</Text>}
            <SourceLine
              title={item.source.title}
              version={item.version}
              reviewedAt={item.reviewedAt}
              url={item.source.url}
            />
            {detail?.id === item.id ? (
              <>
                <Button label="收起" variant="secondary" onPress={() => setDetail(null)} />
              </>
            ) : (
              <Button
                label="查看正文"
                variant="secondary"
                onPress={() => setDetail(item)}
                accessibilityHint="查看审核正文、来源与非医疗定位"
              />
            )}
          </Card>
        ))
      )}
    </Screen>
  );
}
