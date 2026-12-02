import "dotenv/config";
import { runComplianceSweep } from "./services/compliance";
import { runPromoMigrationSweep } from "./services/woovi";

async function main() {
  const compliance = await runComplianceSweep();
  console.log("Compliance concluído", compliance);
  // Uma falha na rotina de cobrança não deve impedir os alertas de compliance (e vice-versa).
  try {
    const promo = await runPromoMigrationSweep();
    console.log("Migração de ofertas promocionais concluída", promo);
  } catch (error) {
    console.error("[Promo sweep]", error);
    process.exitCode = 1;
  }
}

main()
  .then(() => process.exit(process.exitCode ?? 0))
  .catch(error => {
    console.error(error);
    process.exit(1);
  });
