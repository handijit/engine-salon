import { operation, operationTable } from "@handijitcom/engine-kit/sqlite";
import { OUTPUT_NAMES, salonError } from "@handijitcom/engine-salon";
import { staffStatementTemplate } from "@handijitcom/domain-employee";
import { staffAccountOps } from "@handijitcom/domain-employee/sqlite";
import type { OperationTable } from "@handijitcom/engine-kit/sqlite";

import { nothing } from "../input";
import type { StaffLedger } from "../staff-account";
import type { SalonWorld } from "../world";

/** `personnel`: what each person earned, was paid and is owed, on their one account. */
const personnelModule = (
  { data, lists, operations, outputs, services: { employee } }: SalonWorld,
  { account, accrueRent }: StaffLedger
): OperationTable => {
  outputs.register({
    code: "staff-statement",
    layouts: { A4: staffStatementTemplate({ key: "salon.staff-statement" }) },
    title: (staffId) => {
      const card = employee.staff.get(staffId as never);
      if (card === null) throw salonError("NOT_FOUND", "Çalışan bulunamadı.");
      return `${OUTPUT_NAMES["staff-statement"] as string} ${card.name}`;
    },
    data: (staffId, company, { month }) => {
      const statement = account.statement(
        staffId,
        typeof month === "string" ? month : null
      );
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
          title: lists.find("staff_role", role)?.label ?? "",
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
