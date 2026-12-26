import Ionicons from '@expo/vector-icons/Ionicons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import type { Topic, HealthContent } from '@wellloop/contracts/types';
import { colors, Button } from '../../../components/ui';
import { fetchGoal, fetchHealthCatalog, isDemoMode } from '../../../features/b/api';
import { Cover } from '../../../features/b/HealthCover';

export default function HealthScreen() {
  const [retry, setRetry] = useState(0);
  return <Library key={retry} onRetry={() => setRetry(value => value + 1)} />;
}

function Library({ onRetry }: { onRetry: () => void }) {
  const { width } = useWindowDimensions();
  const wide = width >= 820;
  const [catalog, setCatalog] = useState<{ topics: Topic[]; items: HealthContent[] }>();
  const [goal, setGoal] = useState<string>();
  const [selected, select] = useState('');
  const [error, setError] = useState('');
  useFocusEffect(useCallback(() => {
    let active = true;
    Promise.all([fetchHealthCatalog(), fetchGoal().catch(() => null)])
      .then(([data, current]) => {
        if (!active) return;
        setError('');
        setCatalog(data);
        setGoal(current?.goalCode);
      })
      .catch(e => { if (active) setError(e instanceof Error ? e.message : '加载失败'); });
    return () => { active = false; };
  }, []));

  const { topics = [], items = [] } = catalog ?? {};
  const topic = (code: string) => topics.find(t => t.code === code)?.title;
  const visible = items.filter(item => !selected || item.topicCode === selected);
  const featured = visible.find(item => item.topicCode === goal) ?? visible[0];
  const others = visible.filter(item => item !== featured);
  if (!selected && goal) others.sort((a, b) => Number(b.topicCode === goal) - Number(a.topicCode === goal));
  const open = (id: string) => router.push({ pathname: '/article', params: { id } });

  return <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={s.content}>
    <Text accessibilityRole="header" style={s.title}>健康知识</Text>
    {isDemoMode() && <Text>演示数据</Text>}
    {!!error ? <View style={{gap: 14}}><Text>{error}</Text><Button label="重试" onPress={onRetry} /></View>
      : !catalog ? <ActivityIndicator color={colors.primary} /> : <>
      {featured && <Pressable accessibilityRole="button" onPress={() => open(featured.id)}
        style={({pressed})=>[s.hero, wide && { flexDirection: 'row-reverse' }, pressed && s.dim]}>
        <View style={wide ? {width: '47%', minHeight: 232} : {width: '100%', aspectRatio: 2.1}}>
          <View style={StyleSheet.absoluteFill}><Cover item={featured} /></View>
        </View>
        <View style={[s.heroCopy, wide && {flex: 1, padding: 30}]}>
          <Text style={s.eyebrow}>{featured.topicCode === goal ? '为你推荐' : '本期精选'}　·　{topic(featured.topicCode)}</Text>
          <Text style={[s.headline, wide && {fontSize: 26, lineHeight: 36}]}>{featured.title}</Text>
          <Text style={s.intro}>{featured.body.split('\n\n')[0]}</Text>
          <View style={s.read}><Text style={{color: colors.primary, fontWeight: '700'}}>阅读文章</Text>
            <Ionicons name="arrow-forward" size={17} color={colors.primary}/></View>
        </View>
      </Pressable>}
      <View style={s.filters}>
        {[{code:'',title:'全部'},...topics].map(t => <Pressable key={t.code}
          accessibilityRole="button" accessibilityState={{selected: selected === t.code}}
          onPress={() => select(t.code)} style={[s.chip, width < 360 && {paddingHorizontal: 6}, selected === t.code && {backgroundColor: colors.primary}]}>
          <Text style={{fontSize: 14, fontWeight:'600', color:selected === t.code ? 'white':colors.primary}}>{t.title}</Text>
        </Pressable>)}
      </View>
      {!visible.length && <Text>这个主题暂无可阅读的内容，请选择其他主题。</Text>}
      <View style={s.grid}>
        {others.map(item => <Pressable accessibilityRole="button" key={item.id} onPress={() => open(item.id)}
          style={({pressed})=>[s.card, {width:wide ? '49%' : '100%'}, pressed && s.dim]}>
          {width >= 360 && <Cover item={item} small />}
          <View style={s.description}>
            <Text style={s.tag}>{topic(item.topicCode)}  ·  {item.source.title.split(' · ')[0]}  ·  约 {Math.ceil(item.body.length / 300)} 分钟</Text>
            <Text style={s.heading}>{item.title}</Text>
            <Text numberOfLines={2} style={s.summary}>{item.body.split('\n\n')[0]}</Text>
          </View>
        </Pressable>)}
      </View>
      <Text style={s.summary}>内容仅供一般健康教育参考，不能替代专业诊断或治疗。</Text>
    </>}
  </ScrollView>;
}

const s = StyleSheet.create({
  content: {maxWidth: 1020, width:'100%', alignSelf:'center', padding: 18, gap:18, paddingBottom:40},
  title:{fontWeight:'800',fontSize:30,color:colors.primary},
  hero:{borderRadius:24,overflow:'hidden',backgroundColor:colors.primary},
  heroCopy:{padding:20,justifyContent:'center',gap:9},
  eyebrow:{color:colors.lime,fontWeight:'700',fontSize:14},
  headline:{fontWeight:'800',color:'white',fontSize:22,lineHeight:32},
  intro:{fontSize:15,lineHeight:23,color:'#E0EFE6'},
  read:{flexDirection:'row',alignItems:'center',gap:9,alignSelf:'flex-start',marginTop:7,paddingHorizontal:17,minHeight:42,borderRadius:22,backgroundColor:colors.lime},
  filters:{flexDirection:'row',flexWrap:'wrap',gap:6},
  chip:{borderRadius:24,backgroundColor:colors.mint,minHeight:48,paddingHorizontal:11,justifyContent:'center'},
  grid:{flexDirection:'row',justifyContent:'space-between',flexWrap:'wrap',rowGap:14},
  card:{flexDirection:'row',alignItems:'center',borderRadius:19,padding:14,gap:14,backgroundColor:'white',borderWidth:1,borderColor:colors.border},
  description:{flex:1,gap:5},
  tag:{fontSize:12,fontWeight:'600',color:colors.accent,lineHeight:18},
  heading:{fontSize:16,lineHeight:24,color:colors.text,fontWeight:'700'},
  summary:{fontSize:14,lineHeight:21,color:colors.muted},
  dim:{opacity:0.8},
});
