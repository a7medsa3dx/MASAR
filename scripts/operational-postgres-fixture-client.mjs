import {pathToFileURL} from "node:url";
import {env} from "node:process";

export async function createFixtureClient(){
  const url = new URL(env.TEAMHUB_OPERATIONAL_DATABASE_URL);
  if(!["postgres:","postgresql:"].includes(url.protocol) || url.hostname!=="127.0.0.1" ||
    !/^\/[a-z_]+$/.test(url.pathname) || !url.port ||
    [...url.searchParams].some(([key,value])=>key!=="sslmode"||value!=="disable"))
    throw Error("Operational fixtures require an explicit loopback PostgreSQL database.");
  const {default:pg}=globalThis.Deno
    ? await import("npm:pg@8.16.3")
    : await import(pathToFileURL(env.TEAMHUB_TEST_PG_MODULE));
  return new pg.Client({connectionString:url.href});
}
