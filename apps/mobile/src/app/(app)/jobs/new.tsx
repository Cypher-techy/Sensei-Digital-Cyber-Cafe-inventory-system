/**
 * Create a cyber service job from the counter phone.
 *
 * Printing is priced per page × copies, so the estimate shown here is a preview:
 * the server recalculates the quote from the service's colour/BW rates when the job
 * is saved. The job is created with a real service id, so the price list can never be
 * invented on the phone.
 */
import * as React from "react";
import { Alert, Pressable, StyleSheet, Text, View } from "react-native";
import { useRouter } from "expo-router";
import { Ionicons } from "@expo/vector-icons";
import { formatMoney } from "@/lib/utils";
import { errorMessage } from "@/lib/api";
import { useCreateJob, useCustomers, useServices } from "@/hooks/use-data";
import { Badge, Card, EmptyState, ErrorState, Loading, PageHeader, Screen, SectionTitle } from "@/components/ui";
import { Button, Field, SegmentedControl } from "@/components/controls";
import { colors, radius, spacing, typography } from "@/theme/tokens";

export default function NewJobScreen() {
  const router = useRouter();
  const services = useServices();
  const customers = useCustomers();
  const createJob = useCreateJob();

  const [serviceId, setServiceId] = React.useState<string | null>(null);
  const [customerId, setCustomerId] = React.useState<string | null>(null);
  const [walkInName, setWalkInName] = React.useState("");
  const [description, setDescription] = React.useState("");
  const [pages, setPages] = React.useState("1");
  const [copies, setCopies] = React.useState("1");
  const [colourMode, setColourMode] = React.useState<"black_white" | "colour">("black_white");
  const [duplex, setDuplex] = React.useState(false);
  const [priority, setPriority] = React.useState<"normal" | "urgent">("normal");

  const service = (services.data?.services ?? []).find((row) => row.id === serviceId) ?? null;

  // Preview only — the server prices the job.
  const estimate = React.useMemo(() => {
    if (!service) return 0;
    const unit = Number(service.unit_price ?? 0);
    if (!service.supports_print_options) return unit;
    const rate =
      colourMode === "colour"
        ? Number(service.color_price ?? unit)
        : Number(service.bw_price ?? unit);
    return Math.max(Number(service.minimum_charge ?? 0), rate * Number(pages || 0) * Number(copies || 0));
  }, [colourMode, copies, pages, service]);

  const submit = React.useCallback(async () => {
    if (!service) {
      Alert.alert("Choose a service", "Pick what the customer came in for.");
      return;
    }
    if (description.trim().length < 3) {
      Alert.alert("Describe the job", "A short description helps whoever does the work.");
      return;
    }

    try {
      const response = await createJob.mutateAsync({
        service_id: service.id,
        customer_id: customerId,
        customer_name: customerId ? undefined : walkInName.trim() || "Walk-in",
        description: description.trim(),
        quantity: 1,
        pages: service.supports_print_options ? Number(pages) || 1 : null,
        copies: Number(copies) || 1,
        paper_size: "A4",
        colour_mode: service.supports_print_options ? colourMode : null,
        duplex,
        priority,
        quoted_total: Number(estimate.toFixed(2)),
      });

      router.replace("/jobs");
      Alert.alert("Job booked", `${response.job.job_number} is in the queue.`);
    } catch (error) {
      Alert.alert("Could not create the job", errorMessage(error));
    }
  }, [
    colourMode,
    copies,
    createJob,
    customerId,
    description,
    duplex,
    estimate,
    pages,
    priority,
    router,
    service,
    walkInName,
  ]);

  if (services.isLoading) {
    return (
      <Screen>
        <PageHeader title="New job" back />
        <Loading label="Loading services…" />
      </Screen>
    );
  }

  if (services.isError) {
    return (
      <Screen>
        <PageHeader title="New job" back />
        <ErrorState message={errorMessage(services.error)} onRetry={() => void services.refetch()} />
      </Screen>
    );
  }

  const list = services.data?.services ?? [];
  if (list.length === 0) {
    return (
      <Screen>
        <PageHeader title="New job" back />
        <EmptyState
          icon="print-outline"
          title="No services configured"
          message="The owner needs to add the cyber service catalogue before jobs can be booked."
        />
      </Screen>
    );
  }

  return (
    <Screen>
      <PageHeader title="New job" subtitle="Printing, typing, scanning, internet" back />

      <SectionTitle>Service</SectionTitle>
      <View style={styles.chips}>
        {list.map((row) => {
          const active = row.id === serviceId;
          return (
            <Pressable
              key={row.id}
              onPress={() => setServiceId(row.id)}
              style={[styles.chip, active && styles.chipActive]}
            >
              <Text style={[styles.chipText, active && styles.chipTextActive]} numberOfLines={1}>
                {row.name}
              </Text>
              <Text style={[styles.chipPrice, active && styles.chipTextActive]}>
                {formatMoney(row.unit_price)}
              </Text>
            </Pressable>
          );
        })}
      </View>

      {service ? (
        <Card style={styles.card}>
          <Field
            label="What needs doing?"
            placeholder="Print 12 pages of an assignment, double sided"
            value={description}
            onChangeText={setDescription}
            multiline
            icon="document-text-outline"
          />

          {service.supports_print_options ? (
            <>
              <View style={styles.two}>
                <View style={styles.flex}>
                  <Field label="Pages" value={pages} onChangeText={setPages} keyboardType="number-pad" />
                </View>
                <View style={styles.flex}>
                  <Field label="Copies" value={copies} onChangeText={setCopies} keyboardType="number-pad" />
                </View>
              </View>

              <SegmentedControl
                options={[
                  { value: "black_white", label: "B & W" },
                  { value: "colour", label: "Colour" },
                ]}
                value={colourMode}
                onChange={(next) => setColourMode(next as "black_white" | "colour")}
              />

              <Pressable style={styles.switchRow} onPress={() => setDuplex((current) => !current)}>
                <Ionicons
                  name={duplex ? "checkbox" : "square-outline"}
                  size={20}
                  color={duplex ? colors.brand[600] : colors.textMuted}
                />
                <Text style={styles.switchLabel}>Double sided</Text>
              </Pressable>
            </>
          ) : null}

          <View style={styles.switchRow}>
            <Pressable style={styles.row} onPress={() => setPriority(priority === "urgent" ? "normal" : "urgent")}>
              <Ionicons
                name={priority === "urgent" ? "flash" : "flash-outline"}
                size={18}
                color={priority === "urgent" ? colors.warning : colors.textMuted}
              />
              <Text style={styles.switchLabel}>Urgent</Text>
            </Pressable>
            <Badge label={`Est. ${formatMoney(estimate)}`} tone="brand" />
          </View>
        </Card>
      ) : null}

      <SectionTitle>Customer</SectionTitle>
      <Card style={styles.card}>
        {customerId ? (
          <View style={styles.between}>
            <Text style={styles.switchLabel}>
              {(customers.data?.data ?? []).find((row) => row.id === customerId)?.full_name ?? "Selected customer"}
            </Text>
            <Button label="Change" size="sm" variant="ghost" onPress={() => setCustomerId(null)} />
          </View>
        ) : (
          <>
            <Field
              label="Walk-in name (optional)"
              placeholder="Leave blank for an anonymous customer"
              value={walkInName}
              onChangeText={setWalkInName}
              icon="person-outline"
            />
            {(customers.data?.data ?? []).length > 0 ? (
              <View style={styles.chips}>
                {(customers.data?.data ?? []).slice(0, 8).map((customer) => (
                  <Pressable
                    key={customer.id}
                    onPress={() => setCustomerId(customer.id)}
                    style={styles.chip}
                  >
                    <Text style={styles.chipText} numberOfLines={1}>
                      {customer.full_name ?? customer.phone ?? "Customer"}
                    </Text>
                  </Pressable>
                ))}
              </View>
            ) : null}
          </>
        )}
      </Card>

      <Button
        label={service ? `Book job · ${formatMoney(estimate)}` : "Choose a service"}
        onPress={() => void submit()}
        loading={createJob.isPending}
        disabled={!service}
        size="lg"
      />
      <Text style={styles.hint}>
        The final charge is calculated by the server from the service price list; this estimate is a guide for the
        customer.
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: spacing.sm },
  chip: {
    paddingHorizontal: spacing.md,
    paddingVertical: 8,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    minWidth: 110,
    gap: 2,
  },
  chipActive: { backgroundColor: colors.brand[600], borderColor: colors.brand[600] },
  chipText: { ...typography.caption, color: colors.text, fontWeight: "600" },
  chipPrice: { ...typography.caption, color: colors.textMuted },
  chipTextActive: { color: colors.inverse },
  card: { gap: spacing.md },
  two: { flexDirection: "row", gap: spacing.md },
  switchRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  row: { flexDirection: "row", alignItems: "center", gap: spacing.sm },
  switchLabel: { ...typography.body, color: colors.text },
  between: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: spacing.sm },
  hint: { ...typography.caption, color: colors.textMuted, textAlign: "center" },
});
