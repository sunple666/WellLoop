import { Text, View } from 'react-native';
import Svg, { Circle, G, Path, Rect } from 'react-native-svg';
import { colors, ui } from './ui';

export function Brand() {
  return <View style={[ui.row, { gap: 9 }]}>
    <Svg width={40} height={40} viewBox="0 0 40 40">
      <Rect width="40" height="40" rx="14" fill={colors.primary}/>
      <Path d="M31 17C30 9 23 10 19 18S10 30 9 22C8 14 15 13 20 22S31 30 31 22" fill="none" stroke={colors.lime} strokeWidth={3.4} strokeLinecap="round"/>
      <Circle cx="29" cy="11" r="3" fill="#FFBE63"/>
    </Svg>
    <Text style={{ fontSize: 25, color: colors.primary, fontWeight: '800', letterSpacing: -1 }}>WellLoop</Text>
  </View>;
}

export function Landscape() {
  return <Svg width="100%" height="100%" viewBox="0 0 420 235" preserveAspectRatio="xMidYMid slice">
    <Rect width={420} height={235} fill="#E2F0DC"/>
    <Circle cx={288} cy={87} r={74} fill="#F0F2D4"/>
    <Circle cx={288} cy={87} r={47} fill="#FFBF61"/>
    <Path d="M0 59H75Q78 43 95 45Q112 32 127 52Q143 46 149 59Z M321 76H429V62L394 54Q371 45 363 68Q338 57 321 76" fill="#FFFCED"/>
    <Path d="M0 93Q65 62 152 104T334 102Q400 71 420 83V235H0Z" fill="#B4D5B0"/>
    <Path d="M0 113Q61 140 134 116T260 111Q327 131 420 110V235H0Z" fill="#85B896"/>
    <Path d="M0 110Q64 87 169 142T420 93V235H0Z" fill="#4C9475"/>
    <Path d="M0 149C85 95 144 174 237 146Q332 110 420 119V235H0Z" fill="#C9DF84"/>
    <Path d="M257 147C227 158 117 166 188 180S351 204 272 235H174C386 195 22 190 257 147" fill="#FFF4CD"/>
    <Path d="M0 124Q91 135 145 196L201 235H0Z" fill="#28795C"/>
    <Path d="M420 139Q325 133 257 182Q348 203 274 235H420Z" fill="#66A56D"/>
    <Path d="M0 183Q83 165 170 235H0ZM420 167Q352 188 316 235H420Z" fill="#10523F"/>
    {[[30,158,1.5],[64,172,1],[96,183,0.68],[381,156,1.2],[353,165,0.75],[315,142,0.36],[326,143,0.49]].map(([x,y,k])=>
      <G key={x} transform={'translate('+x+' '+y+') scale('+k+')'}>
        <Path d="M0 0V-51" stroke="#144F3E" strokeWidth={3}/>
        <Path d="M0 -75L-11 -49L-6 -51L-16 -30L-9 -33L-19 -12Q0 -7 19 -12L9 -33L16 -30L6 -51L11 -49Z" fill="#175B47"/>
        <Path d="M0 -75L-11 -49L-6 -51L-16 -30L-9 -33L-19 -12L0 -9Z" fill="#206F55"/>
      </G>)}
    <Path d="M182 46q6 -2 11 4q3 -7 10 -8M209 31q4 -1 8 3q3 -5 8 -6M158 66q4 -1 7 3q2 -5 7 -6" fill="none" stroke="#19543E" strokeWidth="2.4" strokeLinecap="round"/>
    <G transform="translate(201 155) rotate(7)">
      <Path d="M-3 -22L-9 -9L-17 -3M-1 -22L7 -15L12 0" stroke="#123E36" fill="none" strokeWidth="5" strokeLinecap="round"/>
      <Path d="M-2 -39L-12 -32L-14 -23M1 -36L9 -29L16 -35" fill="none" stroke="#A75534" strokeWidth="3.5" strokeLinecap="round"/>
      <Path d="M-9 -20L-6 -39Q-4 -44 5 -40L7 -34L3 -20Z" fill="#F36C36"/>
      <Circle cx="2" cy="-46" r="5.5" fill="#B66039"/>
      <Path d="M-3 -43Q-9 -55 5 -52L9 -48L0 -48Z" fill="#143F32"/>
      <Path d="M-20 -2h6M10 1h6" stroke="#FFF9E4" strokeWidth={3} strokeLinecap="round"/>
    </G>
    {[[29,191],[57,211],[98,199],[379,204],[320,177],[133,150],[357,221],[390,186]].map(([x,y])=>
      <G key={x} transform={'translate('+x+' '+y+')'}>
        <Path d="M0 10L1 2L4 7L9 2" stroke="#A7CB68" strokeWidth={2} fill="none"/>
        <Circle cx={1} cy={1} r={3} fill="#FFCC61"/>
      </G>)}
  </Svg>;
}

export function ProgressRing({ value, label, size = 94 }: { value: number | null; label: string; size?: number }) {
  const length = 2 * Math.PI * 43;
  return <View accessible accessibilityLabel={label} style={{ width: size, height: size, alignItems: 'center', justifyContent: 'center' }}>
    <Svg width={size} height={size} viewBox="0 0 100 100" style={{ position: 'absolute' }}>
      <Circle cx={50} cy={50} r={43} stroke="#407465" strokeWidth={9} fill="none"/>
      {!!value && <Circle cx={50} cy={50} r={43} fill="none" stroke={colors.lime} strokeWidth={9}
        strokeLinecap="round" transform="rotate(-90 50 50)" strokeDasharray={[length * value, length]} />}
    </Svg>
    <Text adjustsFontSizeToFit numberOfLines={1} style={{ maxWidth: '76%', color: '#FFF', fontSize: 22, fontWeight: '800' }}>
      {value === null ? '—' : Math.round(value * 100) + '%'}
    </Text>
  </View>;
}
