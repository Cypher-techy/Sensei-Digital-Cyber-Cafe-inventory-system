"use client";

import * as React from "react";
import { useQueryClient } from "@tanstack/react-query";
import {
  Copy,
  KeyRound,
  Loader2,
  ShieldCheck,
  UserCog,
  UserPlus,
  Users,
} from "lucide-react";
import { toast } from "sonner";
import {
  formatDateTime,
  ROLE_LABELS,
  ROLES,
  type AppRole,
} from "@sensei/shared";
import { useChangeRole, useChangeStatus, useInviteUser, useUsers, type StaffProfile } from "@/hooks/use-api";
import { useSession } from "@/components/providers/session-provider";
import { PageHeader } from "@/components/shared/page-header";
import { SearchInput } from "@/components/shared/search-input";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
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
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { Textarea } from "@/components/ui/textarea";

const ASSIGNABLE: AppRole[] = ["admin", "manager", "cashier", "employee"];

export function UsersView() {
  const { session } = useSession();
  const queryClient = useQueryClient();
  const [search, setSearch] = React.useState("");
  const [inviteOpen, setInviteOpen] = React.useState(false);
  const [editing, setEditing] = React.useState<StaffProfile | null>(null);

  const { data, isLoading, isError, error, refetch } = useUsers();
  const isOwner = session?.profile.role === "owner";

  const users = React.useMemo(() => {
    const list = data?.users ?? [];
    if (!search) return list;
    const term = search.toLowerCase();
    return list.filter(
      (user) => user.full_name.toLowerCase().includes(term) || (user.email ?? "").toLowerCase().includes(term)
    );
  }, [data?.users, search]);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader
        title="Users & roles"
        description="Every person who can sign in. Role changes are audited and only the owner can appoint administrators."
        actions={
          <Button size="sm" onClick={() => setInviteOpen(true)}>
            <UserPlus className="size-4" aria-hidden />
            Add staff account
          </Button>
        }
      >
        <div className="flex items-center gap-3">
          <SearchInput value={search} onChange={setSearch} placeholder="Search staff…" className="max-w-xs" />
          <Badge variant="outline" className="ml-auto tabular-nums">
            {users.length} accounts
          </Badge>
        </div>
      </PageHeader>

      {isLoading ? (
        <LoadingState rows={5} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "Users could not be loaded."} onRetry={() => void refetch()} />
      ) : users.length === 0 ? (
        <EmptyState title="No staff accounts" description="Add an account so a colleague can sign in." icon={Users} />
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Staff member</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Status</TableHead>
                <TableHead>Last sign-in</TableHead>
                <TableHead>Joined</TableHead>
                <TableHead />
              </TableRow>
            </TableHeader>
            <TableBody>
              {users.map((user) => {
                const isSelf = user.id === session?.profile.id;
                return (
                  <TableRow key={user.id}>
                    <TableCell>
                      <p className="font-medium">
                        {user.full_name || "Unnamed"}
                        {isSelf ? <span className="ml-1.5 text-xs text-muted-foreground">(you)</span> : null}
                      </p>
                      <p className="text-xs text-muted-foreground">{user.email ?? "—"}</p>
                    </TableCell>
                    <TableCell>
                      <Badge variant={user.role === "owner" ? "default" : user.role === "admin" ? "info" : "secondary"}>
                        <ShieldCheck className="mr-1 size-3" aria-hidden />
                        {ROLE_LABELS[user.role as AppRole] ?? user.role}
                      </Badge>
                    </TableCell>
                    <TableCell>
                      <Badge variant={user.status === "active" ? "success" : user.status === "suspended" ? "warning" : "destructive"}>
                        {user.status}
                      </Badge>
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">
                      {user.last_login_at ? formatDateTime(user.last_login_at) : "Never"}
                    </TableCell>
                    <TableCell className="text-xs text-muted-foreground">{formatDateTime(user.created_at)}</TableCell>
                    <TableCell className="text-right">
                      {user.role !== "owner" && !isSelf ? (
                        <Button size="sm" variant="ghost" onClick={() => setEditing(user)}>
                          <UserCog className="size-3.5" aria-hidden />
                          Manage
                        </Button>
                      ) : null}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </Card>
      )}

      <Card className="mt-4 p-4">
        <h3 className="mb-2 text-sm font-semibold">What each role can do</h3>
        <dl className="grid gap-2 text-xs sm:grid-cols-2">
          <div><dt className="font-medium">Owner</dt><dd className="text-muted-foreground">Everything, including appointing administrators and changing business settings.</dd></div>
          <div><dt className="font-medium">Administrator</dt><dd className="text-muted-foreground">Full operations, staff accounts and audit trail — but cannot alter the owner.</dd></div>
          <div><dt className="font-medium">Manager</dt><dd className="text-muted-foreground">Purchases, refunds, expenses, stock and reports.</dd></div>
          <div><dt className="font-medium">Cashier</dt><dd className="text-muted-foreground">POS, customers, held bills and job intake.</dd></div>
          <div><dt className="font-medium">Employee</dt><dd className="text-muted-foreground">Only the jobs assigned to them.</dd></div>
        </dl>
      </Card>

      <InviteDialog
        open={inviteOpen}
        onOpenChange={setInviteOpen}
        canAppointAdmin={isOwner}
        onInvited={() => {
          void queryClient.invalidateQueries({ queryKey: ["users"] });
          void refetch();
        }}
      />

      <ManageUserDialog
        user={editing}
        onClose={() => setEditing(null)}
        isOwner={isOwner}
        onUpdated={() => void refetch()}
      />
    </div>
  );
}

function InviteDialog({
  open,
  onOpenChange,
  canAppointAdmin,
  onInvited,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  canAppointAdmin: boolean;
  onInvited: () => void;
}) {
  const invite = useInviteUser();
  const [fullName, setFullName] = React.useState("");
  const [email, setEmail] = React.useState("");
  const [phone, setPhone] = React.useState("");
  const [role, setRole] = React.useState<AppRole>("employee");
  const [error, setError] = React.useState<string | null>(null);
  const [created, setCreated] = React.useState<{ email: string; password: string } | null>(null);

  React.useEffect(() => {
    if (open) {
      setFullName("");
      setEmail("");
      setPhone("");
      setRole("employee");
      setError(null);
      setCreated(null);
    }
  }, [open]);

  const assignable = canAppointAdmin ? ASSIGNABLE : ASSIGNABLE.filter((option) => option !== "admin");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Add a staff account</DialogTitle>
          <DialogDescription>
            A temporary password is generated once. Share it in person and ask them to change it immediately.
          </DialogDescription>
        </DialogHeader>

        {created ? (
          <div className="space-y-3">
            <div className="rounded-lg border border-success/30 bg-success/8 p-3 text-sm">
              <p className="flex items-center gap-1.5 font-medium">
                <KeyRound className="size-4 text-success" aria-hidden />
                Account created
              </p>
              <p className="mt-1 text-xs text-muted-foreground">Give these credentials to {created.email}:</p>
              <div className="mt-2 flex items-center gap-2 rounded-md bg-background p-2 font-mono text-sm">
                <span className="flex-1 select-all">{created.password}</span>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => {
                    void navigator.clipboard.writeText(created.password);
                    toast.success("Password copied");
                  }}
                >
                  <Copy className="size-3.5" aria-hidden />
                  Copy
                </Button>
              </div>
              <p className="mt-2 text-[11px] text-muted-foreground">
                This password is shown only once and is never stored in plain text.
              </p>
            </div>
            <Button className="w-full" onClick={() => onOpenChange(false)}>
              Done
            </Button>
          </div>
        ) : (
          <>
            <div className="space-y-3">
              {error ? (
                <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/8 px-3 py-2 text-sm text-destructive">
                  {error}
                </p>
              ) : null}

              <div className="space-y-1.5">
                <Label htmlFor="invite-name">Full name</Label>
                <Input id="invite-name" value={fullName} onChange={(event) => setFullName(event.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="invite-email">Email address</Label>
                <Input id="invite-email" type="email" value={email} onChange={(event) => setEmail(event.target.value)} />
              </div>
              <div className="space-y-1.5">
                <Label htmlFor="invite-phone">Phone (optional)</Label>
                <Input id="invite-phone" value={phone} onChange={(event) => setPhone(event.target.value)} inputMode="tel" />
              </div>
              <div className="space-y-1.5">
                <Label>Role</Label>
                <Select value={role} onValueChange={(value) => setRole(value as AppRole)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {assignable.map((option) => (
                      <SelectItem key={option} value={option}>
                        {ROLE_LABELS[option]}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <DialogFooter>
              <Button variant="outline" onClick={() => onOpenChange(false)} disabled={invite.isPending}>
                Cancel
              </Button>
              <Button
                disabled={invite.isPending || fullName.trim().length < 2 || !email.includes("@")}
                onClick={() => {
                  setError(null);
                  void invite
                    .mutateAsync({
                      full_name: fullName.trim(),
                      email: email.trim(),
                      phone: phone.trim() || undefined,
                      role,
                    })
                    .then((result) => {
                      setCreated({ email: result.user.email, password: result.user.temporary_password });
                      onInvited();
                    })
                    .catch((mutationError: unknown) =>
                      setError(mutationError instanceof Error ? mutationError.message : "The account could not be created")
                    );
                }}
              >
                {invite.isPending ? <Loader2 className="size-4 animate-spin" aria-hidden /> : null}
                Create account
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

function ManageUserDialog({
  user,
  onClose,
  isOwner,
  onUpdated,
}: {
  user: StaffProfile | null;
  onClose: () => void;
  isOwner: boolean;
  onUpdated: () => void;
}) {
  const changeRole = useChangeRole();
  const changeStatus = useChangeStatus();
  const [role, setRole] = React.useState<AppRole>("employee");
  const [status, setStatus] = React.useState("active");
  const [reason, setReason] = React.useState("");
  const [error, setError] = React.useState<string | null>(null);

  React.useEffect(() => {
    if (user) {
      setRole(user.role as AppRole);
      setStatus(user.status);
      setReason("");
      setError(null);
    }
  }, [user]);

  if (!user) return null;

  const roleChanged = role !== user.role;
  const statusChanged = status !== user.status;

  return (
    <Dialog open={Boolean(user)} onOpenChange={(open) => (!open ? onClose() : undefined)}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Manage {user.full_name}</DialogTitle>
          <DialogDescription>{user.email}</DialogDescription>
        </DialogHeader>

        <div className="space-y-3">
          {error ? (
            <p role="alert" className="rounded-md border border-destructive/30 bg-destructive/8 px-3 py-2 text-sm text-destructive">
              {error}
            </p>
          ) : null}

          <div className="space-y-1.5">
            <Label>Role</Label>
            <Select value={role} onValueChange={(value) => setRole(value as AppRole)} disabled={!isOwner}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {(isOwner ? ASSIGNABLE : ASSIGNABLE.filter((option) => option !== "admin")).map((option) => (
                  <SelectItem key={option} value={option}>
                    {ROLE_LABELS[option]}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
            {!isOwner ? <p className="text-xs text-muted-foreground">Only the owner can change roles.</p> : null}
          </div>

          <div className="space-y-1.5">
            <Label>Account status</Label>
            <Select value={status} onValueChange={setStatus}>
              <SelectTrigger>
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="active">Active</SelectItem>
                <SelectItem value="suspended">Suspended</SelectItem>
                <SelectItem value="deactivated">Deactivated</SelectItem>
              </SelectContent>
            </Select>
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="reason">Reason</Label>
            <Textarea
              id="reason"
              rows={2}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
              placeholder="Recorded in the audit trail"
            />
          </div>

          <p className="rounded-md bg-muted/60 px-3 py-2 text-[11px] text-muted-foreground">
            Role and status changes are written to the audit log with your name and a timestamp. Suspending an account
            signs the person out of all devices.
          </p>
        </div>

        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button
            disabled={(!roleChanged && !statusChanged) || reason.trim().length < 3 || changeRole.isPending || changeStatus.isPending}
            onClick={() => {
              setError(null);
              const tasks: Array<Promise<unknown>> = [];
              if (roleChanged) tasks.push(changeRole.mutateAsync({ profile_id: user.id, role, reason: reason.trim() }));
              if (statusChanged) tasks.push(changeStatus.mutateAsync({ profile_id: user.id, status, reason: reason.trim() }));

              void Promise.all(tasks)
                .then(() => {
                  onUpdated();
                  onClose();
                })
                .catch((mutationError: unknown) =>
                  setError(mutationError instanceof Error ? mutationError.message : "The change could not be applied")
                );
            }}
          >
            Save changes
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
