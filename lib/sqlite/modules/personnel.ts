import { operation, operationTable } from "@handijitcom/engine-kit/sqlite";
import { OUTPUT_NAMES } from "@handijitcom/engine-salon";
import { staffStatementTemplate } from "@handijitcom/domain-employee";
import { staffAccountOps } from "@handijitcom/domain-employee/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";

import { daysOf } from "../file-names";
import { nothing } from "../input";
import type { StaffLedger } from "../staff-account";
import type { SalonWorld } from "../world";

/** `personnel`: what each person earned, was paid and is owed, on their one account. */
const personnelModule = (
  {
    clock,
    data,
    lists,
    operations,
    outputs,
    services: { employee },
  }: SalonWorld,
  { account, accrueRent }: StaffLedger
): OperationTable => {
  outputs.register({
    code: "staff-statement",
    fileName: (staffId, params) => ({
      of: (employee.staff.get(staffId as never) as { name: string }).name,
      document: OUTPUT_NAMES["staff-statement"] as string,
      detail: daysOf(params, clock.today()),
    }),
    layouts: { A4: staffStatementTemplate({ key: "salon.staff-statement" }) },
    title: (staffId) =>
      `${OUTPUT_NAMES["staff-statement"] as string} ${(employee.staff.get(staffId as never) as { name: string }).name}`,
    data: (staffId, company, { from, to }) => {
      const statement = account.statement(staffId, {
        from: typeof from === "string" ? from : null,
        to: typeof to === "string" ? to : null,
      });
      const { role } = data.db
        .prepare(
          "SELECT primary_role_code AS role FROM salon_staff_profile WHERE staff_id = ?"
        )
        .get(staffId) as { role: string };
      return {
        company,
        ...statement,
        person: {
          ...statement.person,
          title: lists.labelOf("staff_role", role),
        },
      };
    },
  });
  return {
    ...staffAccountOps(operations, employee, account, { rent: true }),
    ...operationTable(operations, "personnel", {
      /** Every start and every night: the rent of the periods that began. */
      "personnel.rent.accrue": operation({
        input: nothing,
        write: true,
        run: () => ({ charged: accrueRent() }),
      }),
    }),
  };
};

export { personnelModule };
