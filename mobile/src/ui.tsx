import type { ReactNode } from 'react';
import BookOpen from 'lucide-react-native/icons/book-open';
import ChevronLeft from 'lucide-react-native/icons/chevron-left';
import { ActivityIndicator, Pressable, RefreshControl, ScrollView, StyleSheet, Text, TextInput, View, type TextInputProps } from 'react-native';

export const colors = {
  background: '#F8F7F4',
  ink: '#171C35',
  muted: '#626477',
  purple: '#7771C8',
  purpleDark: '#59539C',
  lavender: '#E8E5F5',
  cardBorder: '#D8C9B6',
  fieldBorder: '#DCD8E7',
  white: '#FFFFFF',
  error: '#9C2D28',
};

export const fonts = {
  regular: 'StudyMateInterRegular',
  medium: 'StudyMateInterMedium',
  semibold: 'StudyMateInterSemibold',
  bold: 'StudyMateInterBold',
};

export function Wordmark({ large = false }: { large?: boolean }) {
  return (
    <View style={[ui.wordmark, large && ui.wordmarkLarge]}>
      <BookOpen color={colors.purple} size={large ? 24 : 22} strokeWidth={1.8} accessible={false} />
      <Text style={[ui.wordmarkText, large && ui.wordmarkTextLarge]}>StudyMate</Text>
    </View>
  );
}

export function ScreenHeader({ onBack, label = 'Back' }: { onBack: () => void; label?: string }) {
  return (
    <View style={ui.screenHeader}>
      <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onBack} style={ui.headerBack}>
        <ChevronLeft color={colors.purple} size={22} accessible={false} />
      </Pressable>
      <Text style={ui.wordmarkText}>StudyMate</Text>
    </View>
  );
}

export function Button({ children, onPress, disabled, secondary }: {
  children: string;
  onPress: () => void;
  disabled?: boolean;
  secondary?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={() => onPress()}
      style={({ pressed }) => [
        ui.button,
        secondary && ui.secondary,
        (disabled || pressed) && ui.dimmed,
      ]}
    >
      <Text style={[ui.buttonText, secondary && ui.secondaryText]}>{children}</Text>
    </Pressable>
  );
}

export function Field({ label, ...props }: TextInputProps & { label: string }) {
  return (
    <View style={ui.fieldGroup}>
      <Text style={ui.label}>{label}</Text>
      <TextInput
        {...props}
        accessibilityLabel={label}
        placeholderTextColor={colors.muted}
        style={ui.field}
      />
    </View>
  );
}

export function Screen({ children, top = 24, refreshing = false, onRefresh }: {
  children: ReactNode;
  top?: number;
  refreshing?: boolean;
  onRefresh?: () => void;
}) {
  return (
    <ScrollView
      automaticallyAdjustKeyboardInsets
      keyboardShouldPersistTaps="handled"
      contentContainerStyle={[ui.screen, { paddingTop: top }]}
      refreshControl={onRefresh && <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor={colors.purple} colors={[colors.purple]} />}
    >
      <View style={ui.screenContent}>{children}</View>
    </ScrollView>
  );
}

export function Card({ children }: { children: ReactNode }) {
  return <View style={ui.card}>{children}</View>;
}

export function Loading({ message }: { message: string }) {
  return (
    <View style={ui.loading}>
      <ActivityIndicator color={colors.purple} />
      <Text accessibilityRole="progressbar" style={ui.body}>{message}</Text>
    </View>
  );
}

export function ErrorMessage({ message }: { message: string }) {
  return <Text accessibilityRole="alert" style={ui.error}>{message}</Text>;
}

export const ui = StyleSheet.create({
  screen: {
    alignItems: 'center',
    padding: 24,
  },
  screenContent: {
    width: '100%',
    maxWidth: 480,
    gap: 18,
  },
  heading: { color: colors.ink, fontSize: 28, lineHeight: 34, fontFamily: fonts.semibold },
  section: { color: colors.ink, fontSize: 20, lineHeight: 26, fontFamily: fonts.semibold },
  cardTitle: { color: colors.ink, fontSize: 17, lineHeight: 22, fontFamily: fonts.semibold },
  body: { color: colors.muted, fontSize: 14, lineHeight: 20, fontFamily: fonts.regular },
  label: { color: colors.ink, fontSize: 14, fontFamily: fonts.semibold },
  overline: { color: colors.purpleDark, fontSize: 11, lineHeight: 15, fontFamily: fonts.semibold },
  error: { color: colors.error, fontSize: 14, lineHeight: 21, fontFamily: fonts.regular },
  wordmark: { flexDirection: 'row', alignItems: 'center', gap: 11 },
  wordmarkLarge: { gap: 14 },
  wordmarkText: { color: colors.ink, fontSize: 16, fontFamily: fonts.semibold },
  wordmarkTextLarge: { fontSize: 23 },
  screenHeader: { minHeight: 45, justifyContent: 'center', alignItems: 'center', paddingHorizontal: 48 },
  headerBack: { position: 'absolute', top: 0, left: -8, width: 46, height: 45, justifyContent: 'center' },
  card: {
    backgroundColor: colors.white,
    borderColor: colors.fieldBorder,
    borderWidth: 1,
    borderRadius: 16,
    padding: 18,
    gap: 10,
  },
  button: {
    minHeight: 48,
    justifyContent: 'center',
    backgroundColor: colors.purple,
    borderRadius: 11,
    paddingHorizontal: 16,
    paddingVertical: 12,
  },
  buttonText: { color: colors.white, fontSize: 16, fontFamily: fonts.bold },
  secondary: { backgroundColor: colors.lavender },
  secondaryText: { color: colors.purpleDark },
  dimmed: { opacity: 0.7 },
  fieldGroup: { gap: 8 },
  field: {
    minHeight: 54,
    paddingHorizontal: 15,
    paddingVertical: 12,
    color: colors.ink,
    fontSize: 15,
    fontFamily: fonts.regular,
    backgroundColor: colors.white,
    borderWidth: 1,
    borderColor: colors.fieldBorder,
    borderRadius: 12,
  },
  loading: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 10 },
});
