"use client";

import * as React from "react";
import { useForm } from "react-hook-form";
import { Loader2 } from "lucide-react";
import { productSchema, type ProductInput } from "@sensei/shared";
import { useCategories, useCreateProduct, useUnits } from "@/hooks/use-api";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Textarea } from "@/components/ui/textarea";

type FormValues = {
  sku: string;
  name: string;
  description: string;
  category_id: string;
  unit_id: string;
  cost_price: string;
  retail_price: string;
  wholesale_price: string;
  reorder_level: string;
  barcode: string;
  track_stock: boolean;
  is_sellable: boolean;
};

const DEFAULTS: FormValues = {
  sku: "",
  name: "",
  description: "",
  category_id: "",
  unit_id: "",
  cost_price: "",
  retail_price: "",
  wholesale_price: "",
  reorder_level: "5",
  barcode: "",
  track_stock: true,
  is_sellable: true,
};

export function ProductFormDialog({ open, onOpenChange }: { open: boolean; onOpenChange: (open: boolean) => void }) {
  const { data: categories } = useCategories();
  const { data: units } = useUnits();
  const createProduct = useCreateProduct();
  const [error, setError] = React.useState<string | null>(null);

  const form = useForm<FormValues>({ defaultValues: DEFAULTS });

  React.useEffect(() => {
    if (open) {
      form.reset(DEFAULTS);
      setError(null);
    }
  }, [open, form]);

  async function onSubmit(values: FormValues) {
    setError(null);

    const payload = {
      sku: values.sku.trim(),
      name: values.name.trim(),
      description: values.description.trim() || null,
      category_id: values.category_id || undefined,
      unit_id: values.unit_id || undefined,
      cost_price: Number(values.cost_price || 0),
      retail_price: Number(values.retail_price || 0),
      wholesale_price: values.wholesale_price ? Number(values.wholesale_price) : null,
      reorder_level: Number(values.reorder_level || 0),
      track_stock: values.track_stock,
      is_active: true,
      is_sellable: values.is_sellable,
      barcodes: values.barcode.trim() ? [values.barcode.trim()] : undefined,
    };

    const parsed = productSchema.safeParse(payload);
    if (!parsed.success) {
      setError(parsed.error.issues[0]?.message ?? "Please check the form");
      return;
    }

    if (Number(values.retail_price || 0) < Number(values.cost_price || 0)) {
      setError("The retail price is below the cost price — check this before saving.");
      return;
    }

    try {
      await createProduct.mutateAsync(parsed.data as Record<string, unknown>);
      onOpenChange(false);
    } catch (mutationError) {
      setError(mutationError instanceof Error ? mutationError.message : "The product could not be saved");
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-xl">
        <DialogHeader>
          <DialogTitle>New product</DialogTitle>
          <DialogDescription>
            Prices are in Kenyan Shillings. Stock starts at zero — use Inventory → Receive stock to add opening stock.
          </DialogDescription>
        </DialogHeader>

        <form onSubmit={form.handleSubmit(onSubmit)} className="space-y-4">
          {error ? (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/8 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="sku">SKU</Label>
              <Input id="sku" placeholder="A4-RIM-70G" {...form.register("sku")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="barcode">Barcode (optional)</Label>
              <Input id="barcode" placeholder="Scan or type" {...form.register("barcode")} />
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="name">Product name</Label>
            <Input id="name" placeholder="A4 printing paper — 70gsm rim" {...form.register("name")} />
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label>Category</Label>
              <Select
                value={form.watch("category_id")}
                onValueChange={(value) => form.setValue("category_id", value)}
              >
                <SelectTrigger>
                  <SelectValue placeholder="Choose a category" />
                </SelectTrigger>
                <SelectContent>
                  {(categories?.categories ?? []).map((category) => (
                    <SelectItem key={category.id} value={category.id}>
                      {category.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
            <div className="space-y-1.5">
              <Label>Unit</Label>
              <Select value={form.watch("unit_id")} onValueChange={(value) => form.setValue("unit_id", value)}>
                <SelectTrigger>
                  <SelectValue placeholder="Choose a unit" />
                </SelectTrigger>
                <SelectContent>
                  {(units?.units ?? []).map((unit) => (
                    <SelectItem key={unit.id} value={unit.id}>
                      {unit.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-3">
            <div className="space-y-1.5">
              <Label htmlFor="cost_price">Cost price</Label>
              <Input id="cost_price" inputMode="decimal" placeholder="0.00" {...form.register("cost_price")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="retail_price">Retail price</Label>
              <Input id="retail_price" inputMode="decimal" placeholder="0.00" {...form.register("retail_price")} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="wholesale_price">Wholesale</Label>
              <Input id="wholesale_price" inputMode="decimal" placeholder="optional" {...form.register("wholesale_price")} />
            </div>
          </div>

          <div className="grid gap-3 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor="reorder_level">Reorder level</Label>
              <Input id="reorder_level" inputMode="numeric" {...form.register("reorder_level")} />
              <p className="text-xs text-muted-foreground">We alert you when available stock drops to this level.</p>
            </div>
            <div className="space-y-3 pt-1">
              <label className="flex items-center justify-between gap-3 text-sm">
                <span>Track stock for this item</span>
                <Switch
                  checked={form.watch("track_stock")}
                  onCheckedChange={(value) => form.setValue("track_stock", value)}
                />
              </label>
              <label className="flex items-center justify-between gap-3 text-sm">
                <span>Sell at the counter</span>
                <Switch
                  checked={form.watch("is_sellable")}
                  onCheckedChange={(value) => form.setValue("is_sellable", value)}
                />
              </label>
            </div>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="description">Description (optional)</Label>
            <Textarea id="description" rows={2} placeholder="Notes for staff" {...form.register("description")} />
          </div>

          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => onOpenChange(false)} disabled={createProduct.isPending}>
              Cancel
            </Button>
            <Button type="submit" disabled={createProduct.isPending}>
              {createProduct.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
              Save product
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
