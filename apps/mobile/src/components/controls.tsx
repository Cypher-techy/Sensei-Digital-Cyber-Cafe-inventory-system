/**
 * Form controls with the Sensei look: text field, primary/secondary buttons,
 * quantity stepper, segmented tabs and a money keypad used by the POS screen.
 */
import * as React from "react";
import {
  ActivityIndicator,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
  type TextInputProps,
} from "react-native";
import { Ionicons } from "@expo/vector-icons";
import { colors, radius, spacing, typography } from "@/theme/tokens";

export function Field({
  label,
  error,
  hint,
  icon,
  ...props
}: TextInputProps & {
  label?: string;
  error?: string | null;
  hint?: string;
  icon?: keyof typeof Ionicons.glyphMap;
}) {
  const [focused, setFocused] = React.useState(false);

  return (
    <View style={styles.fieldWrap}>
      {label ? <Text style={styles.fieldLabel}>{label}</Text> : null}
      <View
        style={[
          styles.fieldBox,
          focused && styles.fieldBoxFocused,
          error ? styles.fieldBoxError : null,
        ]}
      >
        {icon ? <Ionicons name={icon} size={18} color={colors.textMuted} /> : null}
        <TextInput
          {...props}
          style={[styles.input, props.style]}
          placeholderTextColor={colors.textMuted}
          onFocus={(event) => {
            setFocused(true);
            props.onFocus?.(event);
          }}
          onBlur={(event) => {
            setFocused(false);
            props.onBlur?.(event);
          }}
        />
      </View>
      {error ? <Text style={styles.fieldError}>{error}</Text> : hint ? <Text style={styles.fieldHint}>{hint}</Text> : null}
    </View>
  );
}

export function Button({
  label,
  onPress,
  variant = "primary",
  loading = false,
  disabled = false,
  icon,
  size = "md",
  style,
}: {
  label: string;
  onPress: () => void;
  variant?: "primary" | "secondary" | "ghost" | "danger" | "success";
  loading?: boolean;
  disabled?: boolean;
  icon?: keyof typeof Ionicons.glyphMap;
  size?: "sm" | "md" | "lg";
  style?: object;
}) {
  const palette = {
    primary: { bg: colors.brand[600], fg: colors.inverse, border: colors.brand[600] },
    secondary: { bg: colors.surface, fg: colors.brand[700], border: colors.border },
    ghost: { bg: "transparent", fg: colors.brand[700], border: "transparent" },
    danger: { bg: colors.danger, fg: colors.inverse, border: colors.danger },
    success: { bg: colors.success, fg: colors.inverse, border: colors.success },
  }[variant];

  const padding = size === "sm" ? spacing.sm : size === "lg" ? spacing.lg : spacing.md;
  const isDisabled = disabled || loading;

  return (
    <Pressable
      onPress={onPress}
      disabled={isDisabled}
      android_ripple={{ color: "rgba(255,255,255,0.25)" }}
      style={({ pressed }) => [
        styles.button,
        {
          backgroundColor: palette.bg,
          borderColor: palette.border,
          paddingVertical: padding,
          paddingHorizontal: size === "sm" ? spacing.md : spacing.lg,
        },
        pressed && !isDisabled && { opacity: 0.85 },
        isDisabled && { opacity: 0.5 },
        style,
      ]}
    >
      {loading ? (
        <ActivityIndicator color={palette.fg} size="small" />
      ) : (
        <>
          {icon ? <Ionicons name={icon} size={size === "sm" ? 15 : 18} color={palette.fg} /> : null}
          <Text style={[styles.buttonText, { color: palette.fg, fontSize: size === "sm" ? 13 : 15 }]}>{label}</Text>
        </>
      )}
    </Pressable>
  );
}

export function QuantityStepper({
  value,
  onChange,
  min = 1,
  max = 999,
}: {
  value: number;
  onChange: (next: number) => void;
  min?: number;
  max?: number;
}) {
  return (
    <View style={styles.stepper}>
      <Pressable
        onPress={() => onChange(Math.max(min, value - 1))}
        style={styles.stepperButton}
        hitSlop={8}
        disabled={value <= min}
      >
        <Ionicons name="remove" size={18} color={value <= min ? colors.textMuted : colors.brand[700]} />
      </Pressable>
      <Text style={styles.stepperValue}>{value}</Text>
      <Pressable
        onPress={() => onChange(Math.min(max, value + 1))}
        style={styles.stepperButton}
        hitSlop={8}
        disabled={value >= max}
      >
        <Ionicons name="add" size={18} color={value >= max ? colors.textMuted : colors.brand[700]} />
      </Pressable>
    </View>
  );
}

export function Tabs<T extends string>({
  tabs,
  value,
  onChange,
}: {
  tabs: Array<{ value: T; label: string; count?: number }>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <View style={styles.tabs}>
      {tabs.map((tab) => {
        const active = tab.value === value;
        return (
          <Pressable
            key={tab.value}
            onPress={() => onChange(tab.value)}
            style={[styles.tab, active && styles.tabActive]}
          >
            <Text style={[styles.tabText, active && styles.tabTextActive]}>
              {tab.label}
              {tab.count !== undefined ? ` (${tab.count})` : ""}
            </Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function SegmentedControl<T extends string>({
  options,
  value,
  onChange,
}: {
  options: Array<{ value: T; label: string; icon?: keyof typeof Ionicons.glyphMap }>;
  value: T;
  onChange: (next: T) => void;
}) {
  return (
    <View style={styles.segmented}>
      {options.map((option) => {
        const active = option.value === value;
        return (
          <Pressable
            key={option.value}
            onPress={() => onChange(option.value)}
            style={[styles.segment, active && styles.segmentActive]}
          >
            {option.icon ? (
              <Ionicons name={option.icon} size={15} color={active ? colors.inverse : colors.textMuted} />
            ) : null}
            <Text style={[styles.segmentText, active && styles.segmentTextActive]}>{option.label}</Text>
          </Pressable>
        );
      })}
    </View>
  );
}

export function Row({
  label,
  value,
  emphasis = false,
  tone,
}: {
  label: string;
  value: string;
  emphasis?: boolean;
  tone?: "default" | "success" | "danger" | "warning";
}) {
  const color =
    tone === "success" ? colors.success : tone === "danger" ? colors.danger : tone === "warning" ? colors.warning : colors.text;

  return (
    <View style={styles.row}>
      <Text style={[styles.rowLabel, emphasis && styles.rowLabelStrong]}>{label}</Text>
      <Text style={[styles.rowValue, emphasis && styles.rowValueStrong, { color }]} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fieldWrap: { gap: 6 },
  fieldLabel: { ...typography.label, color: colors.text },
  fieldBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.surface,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    paddingHorizontal: spacing.md,
    minHeight: 48,
  },
  fieldBoxFocused: { borderColor: colors.brand[500] },
  fieldBoxError: { borderColor: colors.danger },
  input: { ...typography.body, color: colors.text, flex: 1, paddingVertical: spacing.sm },
  fieldError: { ...typography.caption, color: colors.danger },
  fieldHint: { ...typography.caption, color: colors.textMuted },
  button: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: spacing.sm,
    borderRadius: radius.md,
    borderWidth: 1,
  },
  buttonText: { fontWeight: "700", letterSpacing: 0.2 },
  stepper: {
    flexDirection: "row",
    alignItems: "center",
    backgroundColor: colors.brand[50],
    borderRadius: radius.pill,
    padding: 2,
    gap: spacing.xs,
  },
  stepperButton: {
    width: 30,
    height: 30,
    borderRadius: radius.pill,
    backgroundColor: colors.surface,
    alignItems: "center",
    justifyContent: "center",
  },
  stepperValue: { ...typography.label, color: colors.text, minWidth: 22, textAlign: "center" },
  tabs: {
    flexDirection: "row",
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.pill,
    padding: 3,
    gap: 2,
  },
  tab: { flex: 1, paddingVertical: 8, borderRadius: radius.pill, alignItems: "center" },
  tabActive: { backgroundColor: colors.surface },
  tabText: { ...typography.label, color: colors.textMuted },
  tabTextActive: { color: colors.brand[700] },
  segmented: {
    flexDirection: "row",
    backgroundColor: colors.surfaceMuted,
    borderRadius: radius.md,
    padding: 3,
    gap: 3,
  },
  segment: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 5,
    paddingVertical: 9,
    borderRadius: radius.sm,
  },
  segmentActive: { backgroundColor: colors.brand[600] },
  segmentText: { ...typography.label, color: colors.textMuted },
  segmentTextActive: { color: colors.inverse },
  row: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.md, paddingVertical: 3 },
  rowLabel: { ...typography.body, color: colors.textMuted, flexShrink: 1 },
  rowLabelStrong: { color: colors.text, fontWeight: "700" },
  rowValue: { ...typography.body, color: colors.text, fontWeight: "600", fontVariant: ["tabular-nums"] },
  rowValueStrong: { fontSize: 18, fontWeight: "800" },
});
