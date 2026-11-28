"use client";

import * as React from "react";
import { IdCard, Search } from "lucide-react";
import { formatDate, formatMoney, ROLE_LABELS } from "@sensei/shared";
import { useEmployees } from "@/hooks/use-api";
import { PageHeader } from "@/components/shared/page-header";
import { SearchInput } from "@/components/shared/search-input";
import { EmptyState, ErrorState, LoadingState } from "@/components/shared/states";
import { Money } from "@/components/shared/money";
import { Badge } from "@/components/ui/badge";
import { Card } from "@/components/ui/card";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";

export function EmployeesView() {
  const [search, setSearch] = React.useState("");
  const { data, isLoading, isError, error, refetch } = useEmployees();

  const employees = React.useMemo(() => {
    const list = data?.employees ?? [];
    if (!search) return list;
    const term = search.toLowerCase();
    return list.filter(
      (employee) =>
        employee.full_name.toLowerCase().includes(term) ||
        employee.employee_number.toLowerCase().includes(term) ||
        (employee.job_title ?? "").toLowerCase().includes(term)
    );
  }, [data?.employees, search]);

  return (
    <div className="mx-auto max-w-6xl">
      <PageHeader title="Employees" description="Staff records, contracts and salary information. Access roles are managed under Users & roles.">
        <div className="flex items-center gap-3">
          <SearchInput value={search} onChange={setSearch} placeholder="Search staff…" className="max-w-xs" />
          <Badge variant="outline" className="ml-auto tabular-nums">
            {employees.length} staff
          </Badge>
        </div>
      </PageHeader>

      {isLoading ? (
        <LoadingState rows={5} />
      ) : isError ? (
        <ErrorState message={error instanceof Error ? error.message : "Employees could not be loaded."} onRetry={() => void refetch()} />
      ) : employees.length === 0 ? (
        <EmptyState title="No employee records" description="Employee records are separate from login accounts and hold contract details." icon={IdCard} />
      ) : (
        <Card className="overflow-hidden">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Employee</TableHead>
                <TableHead>Role</TableHead>
                <TableHead>Contract</TableHead>
                <TableHead>Hired</TableHead>
                <TableHead className="text-right">Salary</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {employees.map((employee) => (
                <TableRow key={employee.id}>
                  <TableCell>
                    <p className="font-medium">{employee.full_name}</p>
                    <p className="text-xs text-muted-foreground">
                      {employee.employee_number}
                      {employee.job_title ? ` · ${employee.job_title}` : ""}
                    </p>
                  </TableCell>
                  <TableCell className="text-sm">
                    {(employee as unknown as { profile?: { role: keyof typeof ROLE_LABELS } }).profile?.role
                      ? ROLE_LABELS[(employee as unknown as { profile: { role: keyof typeof ROLE_LABELS } }).profile.role]
                      : "—"}
                  </TableCell>
                  <TableCell className="text-sm capitalize">{employee.contract_type?.replace(/_/g, " ")}</TableCell>
                  <TableCell className="text-xs text-muted-foreground">{formatDate(employee.hire_date)}</TableCell>
                  <TableCell className="text-right"><Money value={employee.basic_salary} /></TableCell>
                  <TableCell>
                    <Badge variant={employee.is_active ? "success" : "outline"}>{employee.is_active ? "Active" : "Left"}</Badge>
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </Card>
      )}

      <p className="mt-3 flex items-center gap-1.5 text-xs text-muted-foreground">
        <Search className="size-3" aria-hidden />
        Salary figures are only visible to managers and above.
      </p>
    </div>
  );
}
