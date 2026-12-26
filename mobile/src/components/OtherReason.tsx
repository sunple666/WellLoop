import { useState } from 'react';
import { Text, TextInput, View, Pressable } from 'react-native';
import { suggestTopic, topics, type ReasonDetail } from '@wellloop/contracts/types';
import { colors, ui } from './ui';

export function useOtherReason() {
  const [detail, set] = useState<ReasonDetail>({});
  return { detail, set, reset: () => set({}), valid: !!detail.note?.trim() };
}

export function OtherReason({
  state,
  disabled,
}: {
  state: ReturnType<typeof useOtherReason>;
  disabled?: boolean;
}) {
  const { note = '', topic } = state.detail;
  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: colors.text, fontWeight: '700' }}>请填写具体原因（必填）</Text>
      <TextInput
        accessibilityLabel="具体原因"
        multiline
        maxLength={120}
        editable={!disabled}
        placeholder="例如，最近经常临时加班"
        value={note}
        onChangeText={(text) => state.set({ note: text, topic: suggestTopic(text) })}
        style={[ui.field, { minHeight: 76, textAlignVertical: 'top' }]}
      />
      <Text style={ui.copy}>
        {note.length}/120 · 原文保存在项目后端，AI 仅接收分类和统计。请勿填写隐私信息。
      </Text>
      {state.valid && (
        <>
          <Text style={ui.copy}>用于分析的分类，可点选修改</Text>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
            {topics.map((item) => (
              <Pressable
                key={item}
                accessibilityRole="radio"
                accessibilityLabel={item}
                accessibilityState={{ checked: item === topic }}
                disabled={disabled}
                onPress={() => state.set({ note, topic: item })}
                style={{
                  padding: 10,
                  borderRadius: 12,
                  backgroundColor: item === topic ? colors.primary : colors.mint,
                }}
              >
                <Text style={{ color: item === topic ? 'white' : colors.primary }}>
                  {item === topic ? '✓ ' : ''}
                  {item}
                </Text>
              </Pressable>
            ))}
          </View>
        </>
      )}
    </View>
  );
}
