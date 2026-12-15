import { ScrollView } from 'react-native';
import { colors } from '../../../components/ui';
import { AccountSection } from '../../../features/account/AccountSection';

export default function Profile() {
  return (
    <ScrollView style={{ backgroundColor: colors.background }} contentContainerStyle={{ padding: 20 }}>
      <AccountSection />
    </ScrollView>
  );
}
