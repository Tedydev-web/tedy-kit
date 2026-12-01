import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { BASE, DEPLOY, INFRA, clone } from "./deploy-inventory-fixtures-for-tests.mjs";

export function infraInventory() {
  const deploy = clone(DEPLOY);
  deploy.environments.dev.aws = "infra:dev_aws";
  delete deploy.environments.prod.allowed_hours;
  delete deploy.environments.prod.freeze;
  const infra = clone(INFRA);
  infra.aws.dev_aws = { account_id: "210987654321", region: "ap-southeast-1" };
  return { maps: [{ ...clone(BASE), deploy }], infra };
}

export function writeInfraProfile(profile, inventory = infraInventory()) {
  mkdirSync(join(profile, "projects"), { recursive: true });
  for (const map of inventory.maps) writeFileSync(join(profile, "projects", `${map.name}.json`), JSON.stringify(map, null, 2));
  writeFileSync(join(profile, "infra.json"), JSON.stringify(inventory.infra, null, 2));
  return profile;
}
