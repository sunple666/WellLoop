import Ionicons from '@expo/vector-icons/Ionicons';
import { View } from 'react-native';
import Svg, { Circle, Path, Rect } from 'react-native-svg';
import type { HealthContent } from '@wellloop/contracts/types';
import { Landscape } from '../../components/Illustration';

const icons: Record<string, keyof typeof Ionicons.glyphMap> = {
  hc_sedentary: 'walk', hc_sedentary_commute: 'footsteps', hc_sedentary_evening: 'tv',
  hc_sedentary_phone: 'call', hc_bedtime: 'moon', hc_bedtime_caffeine: 'cafe',
  hc_bedtime_room: 'bed', hc_bedtime_weekend: 'alarm', hc_breaks: 'hourglass',
  hc_breaks_space: 'leaf', hc_breaks_change: 'desktop', hc_breaks_prompt: 'notifications',
};

export function Cover({ item, small = false }: { item: HealthContent; small?: boolean }) {
  const night = item.topicCode === 'bedtime_prep';
  const rest = item.topicCode === 'regular_breaks';
  if (small) {
    const [sky, hill, ink] = night ? ['#E5E4FA','#C6C6EB','#45427D']
      : rest ? ['#FFEAC9','#F8CB8F','#964421'] : ['#DEF0CD','#B9DEB6','#115341'];
    return <View style={{ width: 82, height: 88, borderRadius: 16, overflow: 'hidden', backgroundColor: sky, alignItems: 'center', justifyContent: 'center' }}>
      <Svg width="100%" height="100%" style={{ position: 'absolute' }} viewBox="0 0 82 88">
        <Circle cx="61" cy="22" r="11" fill="#FFFBDB" />
        <Path d="M0 59 Q22 73 49 59 T85 48 V90H0Z" fill={hill}/>
        <Path d="M0 62 Q31 57 82 81V90H0Z" fill={ink} opacity=".16"/>
        <Path d="M16 17l2 5 5 2-5 2-2 5-2-5-5-2 5-2Z" fill="white"/>
      </Svg>
      <Ionicons name={icons[item.id] ?? 'book'} size={36} color={ink} />
    </View>;
  }
  if (!rest && !night) return <Landscape />;
  return <Svg width="100%" height="100%" viewBox="0 0 400 225" preserveAspectRatio="xMidYMid slice">
    <Rect width="400" height="225" fill={night ? '#283660' : '#FFE7BA'}/>
    <Circle cx="260" cy="74" r="48" fill={night ? '#FFF6C1' : '#FFB548'} />
    {night && <>
      <Circle cx="279" cy="57" r="44" fill="#283660"/>
      <Path fill="#FFF6C1" d="M90 32l3 8 8 3-8 3-3 8-3-8-8-3 8-3ZM188 68l2 6 6 2-6 2-2 6-2-6-6-2 6-2ZM331 75l3 9 9 3-9 3-3 9-3-9-9-3 9-3Z"/>
      {[[42,74],[79,89],[149,45],[195,29],[312,34],[270,91],[363,45]].map(([x,y])=><Circle key={x} cx={x} cy={y} r="2" fill="white"/>)}
    </>}
    <Path d="M0 99Q58 62 140 109T295 110Q350 85 400 100V225H0Z" fill={night?'#6B71AC':'#F4AA77'}/>
    <Path d="M0 128Q83 150 186 115T400 135V225H0Z" fill={night?'#49598E':'#B5BD85'}/>
    <Path d="M0 145Q67 106 166 147T400 125V225H0Z" fill={night?'#182D50':'#337469'}/>
    <Rect y="166" width="400" height="59" fill={night?'#635A87':'#CA8857'}/>
    <Path d="M0 168H400" stroke={night?'#C1A8DE':'#FFE9AE'} strokeWidth="6"/>
    <Path d="M83 149Q48 137 56 91Q82 102 83 149M86 146Q89 99 122 97Q117 136 86 146M85 128Q60 75 84 56Q110 83 85 128" fill={night?'#8392BA':'#206359'}/>
    <Path d="M55 135H115L106 182H64Z" fill="#F08A55"/>
    <Path d="M64 136H82L85 182H72Z" fill="#FFBA76"/>
    <Path d="M213 156H331V178H213Z" fill="#F8DB97"/>
    <Path d="M330 158H214Q203 167 214 178H330" stroke="#F29B58" strokeWidth="6" fill="none"/>
    <Path d="M204 185V155Q237 146 270 159Q299 148 341 156V185Z" fill="#174B48"/>
    <Path d="M207 151Q236 139 270 156Q302 139 336 151V177Q299 172 270 182Q239 171 207 177Z" fill="#FFF9DF"/>
    <Path d="M270 156V182" stroke="#C6774D" strokeWidth="3"/>
    <Path d="M186 138Q211 132 206 152Q204 163 186 162" stroke="#FCEDCE" strokeWidth="8" fill="none"/>
    <Path d="M128 128H193V154Q193 185 160 185Q128 185 128 154Z" fill="#FFF0CB"/>
    <Path d="M129 145H193V153H129Z" fill="#FFAC62"/>
    <Path d="M150 117C136 100 166 98 151 78M171 113Q163 100 176 91" fill="none" stroke="#FFF7DB" strokeLinecap="round" strokeWidth="4"/>
  </Svg>;
}
