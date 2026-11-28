/**
 * Sign-in screen.
 *
 * Same credentials as the web app: email + password against
 * `/api/v1/auth/session`. Shows the store name and a plain-language hint about
 * needing internet access so nobody blames the app for a down router.
 */
import * as React from "react";
import { Alert, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, View } from "react-native";
import { Link } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { useAuth } from "@/lib/auth";
import { useForm } from "react-hook-form";
import { zodResolver } from "@hookform/resolvers/zod";
import { signInSchema, type SignInInput } from "@sensei/shared";
import { Button, Field } from "@/components/controls";
import { Card, Screen } from "@/components/ui";
import { colors, radius, spacing, typography } from "@/theme/tokens";
import { config } from "@/lib/config";

export default function SignInScreen() {
  const { signIn } = useAuth();
  const [submitting, setSubmitting] = React.useState(false);
  const [formError, setFormError] = React.useState<string | null>(null);

  const { control, handleSubmit, formState, setValue, watch } = useForm<SignInInput>({
    resolver: zodResolver(signInSchema),
    defaultValues: { email: "", password: "" },
  });

  const email = watch("email");
  const password = watch("password");

  const submit = handleSubmit(async (values) => {
    setSubmitting(true);
    setFormError(null);

    const result = await signIn(values.email, values.password);

    if (!result.ok) {
      setFormError(result.error ?? "Sign in failed.");
      setSubmitting(false);
      return;
    }
    // The auth layout redirects as soon as the session lands.
  });

  return (
    <KeyboardAvoidingView
      style={styles.flex}
      behavior={Platform.OS === "ios" ? "padding" : undefined}
    >
      <Screen contentStyle={styles.content}>
        <View style={styles.brand}>
          <View style={styles.logo}>
            <Ionicons name="wifi" size={34} color={colors.inverse} />
          </View>
          <Text style={styles.brandName}>Sensei Digital</Text>
          <Text style={styles.brandSub}>Cyber Cafe · {config.currency} · Nairobi</Text>
        </View>

        <Card style={styles.card}>
          <Text style={styles.title}>Sign in</Text>
          <Text style={styles.subtitle}>Use the email and password the owner gave you.</Text>

          {formError ? (
            <View style={styles.errorBox}>
              <Ionicons name="alert-circle" size={16} color={colors.danger} />
              <Text style={styles.errorText}>{formError}</Text>
            </View>
          ) : null}

          <Field
            label="Email"
            placeholder="you@senseidigital.co.ke"
            keyboardType="email-address"
            autoCapitalize="none"
            autoComplete="email"
            autoCorrect={false}
            value={email}
            onChangeText={(text) => setValue("email", text, { shouldValidate: formState.isSubmitted })}
            error={formState.errors.email?.message ?? null}
            icon="mail-outline"
            editable={!submitting}
          />

          <Field
            label="Password"
            placeholder="••••••••"
            secureTextEntry
            autoComplete="password"
            value={password}
            onChangeText={(text) => setValue("password", text, { shouldValidate: formState.isSubmitted })}
            error={formState.errors.password?.message ?? null}
            icon="lock-closed-outline"
            editable={!submitting}
            onSubmitEditing={submit}
            returnKeyType="go"
          />

          <Button
            label={submitting ? "Signing in…" : "Sign in"}
            onPress={submit}
            loading={submitting}
            style={styles.submit}
          />

          <Pressable
            onPress={() =>
              Alert.alert(
                "Forgot your password?",
                "Ask the owner or administrator to send you a reset link from the dashboard. They can do it in a few seconds."
              )
            }
          >
            <Text style={styles.forgot}>Forgot your password?</Text>
          </Pressable>
        </Card>

        <View style={styles.footer}>
          <Text style={styles.footerText}>New staff are added by the owner.</Text>
          <Link href="https://senseidigital.co.ke" style={styles.link}>
            <Text style={styles.linkText}>senseidigital.co.ke</Text>
          </Link>
        </View>

        <Text style={styles.note}>
          An internet connection is required. Sales already saved on the server stay safe even if the network drops.
        </Text>
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  content: { justifyContent: "center", gap: spacing.lg, paddingVertical: spacing.xxl, flexGrow: 1 },
  brand: { alignItems: "center", gap: spacing.xs, marginBottom: spacing.md },
  logo: {
    width: 68,
    height: 68,
    borderRadius: radius.lg,
    backgroundColor: colors.brand[700],
    alignItems: "center",
    justifyContent: "center",
    marginBottom: spacing.sm,
  },
  brandName: { ...typography.title, color: colors.brand[800] },
  brandSub: { ...typography.caption, color: colors.textMuted },
  card: { gap: spacing.md, padding: spacing.xl },
  title: { ...typography.heading, color: colors.text },
  subtitle: { ...typography.caption, color: colors.textMuted, marginTop: -8 },
  errorBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: spacing.sm,
    backgroundColor: colors.dangerSoft,
    borderRadius: radius.md,
    padding: spacing.md,
  },
  errorText: { ...typography.caption, color: colors.danger, flex: 1 },
  submit: { marginTop: spacing.sm },
  forgot: { ...typography.caption, color: colors.brand[700], textAlign: "center", fontWeight: "600" },
  footer: { alignItems: "center", gap: 2 },
  footerText: { ...typography.caption, color: colors.textMuted },
  link: { padding: 4 },
  linkText: { ...typography.caption, color: colors.brand[600], fontWeight: "700" },
  note: { ...typography.caption, color: colors.textMuted, textAlign: "center", paddingHorizontal: spacing.lg },
});
