import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { Text, View } from 'react-native';
import type { HealthContent } from '@wellloop/contracts/types';
import { colors, ui } from '../../components/ui';
import { fetchHealthCatalog, isDemoMode } from '../../features/b/api';
import { Cover } from '../../features/b/HealthCover';
import { Button, Screen, SourceLine } from '../../features/b/components/ui';

export default function ArticleScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [item, setItem] = useState<HealthContent>();
  const [error, setError] = useState('');
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    let active = true;
    fetchHealthCatalog().then(({items}) => {
      if (!active) return;
      const match = items.find(entry => entry.id === id);
      if (match) { setItem(match); setError(''); }
      else setError('文章已下架或暂不可用，请返回列表选择其他文章。');
    }).catch(e => { if (active) setError(e instanceof Error ? e.message : '加载失败'); });
    return () => { active = false; };
  }, [id, retry]);

  return <Screen title={item?.title ?? '健康知识'} demo={isDemoMode()} loading={!item && !error}
    subtitle={item && item.source.title.split(' · ')[0] + '   ·   约 ' + Math.ceil(item.body.length / 300) + ' 分钟阅读'}
    error={error} onRetry={() => { setError(''); setRetry(retry + 1); }}>
    {item && <>
      <View style={{width:'100%', aspectRatio:2, borderRadius:20, overflow:'hidden'}}><Cover item={item} /></View>
      {item.body.split('\n\n').map((paragraph, i) => i === 3 ?
        <View key={i} style={{backgroundColor:colors.mint,padding:18,borderRadius:18,gap:10}}>
          <Text style={ui.section}>今天试一试</Text>
          <Text style={{color:colors.primary,fontSize:16,lineHeight:27}}>{paragraph}</Text>
          <Button label="查看今日行动" onPress={() => router.dismissTo('/')} />
        </View> :
        <Text key={i} style={{fontSize:i === 0 ? 19 : 16,fontWeight:i === 0 ? '700':'400',lineHeight:29,color:i === 0 ? colors.primary:colors.text}}>{paragraph}</Text>)}
      <Text style={ui.section}>参考资料</Text>
      <SourceLine title={item.source.title} url={item.source.url} version={item.version} reviewedAt={item.reviewedAt}/>
      <Text style={ui.copy}>内容根据公开资料整理，场景和行动示例由 WellLoop 提供，仅作一般健康参考，不能替代诊断或治疗。</Text>
    </>}
    <Button variant="secondary" label="返回健康知识" onPress={() => router.dismissTo('/health')} />
  </Screen>;
}
