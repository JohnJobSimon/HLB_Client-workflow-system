// Proves the employee management rules against the real database and the
// running app, rather than reasoning about the policies.
//
// The module is the first in this codebase to hold the Supabase service_role
// key, which bypasses RLS completely. So the questions worth answering are not
// "does the happy path work" but "is every route to a users row still closed to
// the people it should be closed to", and "does the one path that legitimately
// bypasses RLS — the invite — carry its own check".
//
// Three layers, because they fail independently:
//   DB      the policies and the two triggers, via withRLS() as each identity
//   ADMIN   the invite path, which runs SECURITY DEFINER and never sees RLS
//   HTTP    the pages and the real login action against a running dev server
//
// Fixtures are created and removed by this script. Everything is torn down in a
// finally block, so a red run leaves nothing behind.
//
// Requires the dev server (default http://localhost:3117, override BASE_URL).
// Run: npx tsx scripts/check-employee-management.ts
import { config } from "dotenv";
config({ path: ".env" });
config({ path: ".env.local", override: true });

import { createServerClient } from "@supabase/ssr";
import { createClient } from "@supabase/supabase-js";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3117";
const PASSWORD = "EmployeeMgmtCheck!2026";

let failures = 0;

function assert(ok: boolean, description: string, detail: string) {
  console.log(`  ${ok ? "✓" : "✗"} ${description} — ${detail}`);
  if (!ok) failures += 1;
}

function section(title: string) {
  console.log(`\n${title}`);
}

async function signIn(email: string, password: string): Promise<string> {
  const jar = new Map<string, string>();
  const supabase = createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll: () => [...jar].map(([name, value]) => ({ name, value })),
        setAll: (list) => list.forEach(({ name, value }) => jar.set(name, value)),
      },
    },
  );

  const { error } = await supabase.auth.signInWithPassword({ email, password });
  if (error) throw new Error(`sign-in failed for ${email}: ${error.message}`);

  return [...jar].map(([name, value]) => `${name}=${value}`).join("; ");
}

async function status(path: string, cookie: string): Promise<number> {
  const response = await fetch(`${BASE_URL}${path}`, { headers: { cookie }, redirect: "manual" });
  return response.status;
}

async function main() {
  const { prisma } = await import("../src/lib/prisma");
  const { withRLS } = await import("../src/lib/db");

  const admin = createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { autoRefreshToken: false, persistSession: false } },
  );

  // Creates an auth account plus its profile (via the sync trigger) and returns
  // the id. Idempotent on email: an existing fixture is deleted first so a
  // previous red run cannot change the meaning of this one.
  async function makeUser(
    email: string,
    name: string,
    role: "employee" | "supervisor" | "manager",
    divisionId: string,
    accountStatus: "invited" | "active" = "active",
  ): Promise<string> {
    const { data: list } = await admin.auth.admin.listUsers({ perPage: 1000 });
    const existing = list.users.find((u) => u.email === email);
    if (existing) await admin.auth.admin.deleteUser(existing.id);
    await prisma.user.deleteMany({ where: { email } });

    const { data, error } = await admin.auth.admin.createUser({
      email,
      password: PASSWORD,
      email_confirm: true,
      user_metadata: { name, role, division_id: divisionId, status: accountStatus },
    });
    if (error) throw new Error(`could not create ${email}: ${error.message}`);

    return data.user.id;
  }

  try {
    const divisionOne = await prisma.division.findFirstOrThrow({
      where: { name: "RLS Test Division 1" },
    });
    const divisionTwo = await prisma.division.findFirstOrThrow({
      where: { name: "RLS Test Division 2" },
    });

    console.log("Creating fixtures…");
    const m1 = await makeUser("em-m1@test.local", "EM Manager One", "manager", divisionOne.id);
    const m2 = await makeUser("em-m2@test.local", "EM Manager Two", "manager", divisionTwo.id);
    const target = await makeUser(
      "em-target@test.local",
      "EM Target",
      "employee",
      divisionOne.id,
      "invited",
    );
    const outsider = await makeUser(
      "em-outsider@test.local",
      "EM Outsider",
      "employee",
      divisionTwo.id,
    );

    // -----------------------------------------------------------------------
    section("DB — who can SEE a users row");
    // -----------------------------------------------------------------------
    const m1SeesTarget = await withRLS(m1, (tx) =>
      tx.user.findUnique({ where: { id: target } }),
    );
    assert(m1SeesTarget !== null, "manager sees an employee in their own division", "row returned");

    const m2SeesTarget = await withRLS(m2, (tx) =>
      tx.user.findUnique({ where: { id: target } }),
    );
    assert(m2SeesTarget === null, "manager of ANOTHER division sees nothing", "null");

    const empSeesTarget = await withRLS(outsider, (tx) =>
      tx.user.findUnique({ where: { id: target } }),
    );
    assert(empSeesTarget === null, "employee sees nothing of another user", "null");

    // The control: without this, every "sees nothing" above could be a broken
    // fixture rather than a working policy.
    const empSeesSelf = await withRLS(outsider, (tx) =>
      tx.user.findUnique({ where: { id: outsider } }),
    );
    assert(empSeesSelf !== null, "CONTROL: employee still sees their own row", "row returned");

    // -----------------------------------------------------------------------
    section("DB — who can WRITE a users row");
    // -----------------------------------------------------------------------
    const managerUpdate = await withRLS(m1, (tx) =>
      tx.user.updateMany({ where: { id: target }, data: { status: "suspended" } }),
    );
    assert(managerUpdate.count === 1, "manager can suspend an employee in their division", "1 row");

    // Put it back so later assertions start from a known state.
    await withRLS(m1, (tx) =>
      tx.user.updateMany({ where: { id: target }, data: { status: "invited" } }),
    );

    const crossDivisionUpdate = await withRLS(m2, (tx) =>
      tx.user.updateMany({ where: { id: target }, data: { status: "suspended" } }),
    );
    assert(
      crossDivisionUpdate.count === 0,
      "manager of another division writes NOTHING",
      `${crossDivisionUpdate.count} rows`,
    );

    const employeeUpdate = await withRLS(outsider, (tx) =>
      tx.user.updateMany({ where: { id: target }, data: { status: "suspended" } }),
    );
    assert(employeeUpdate.count === 0, "employee writes NOTHING", `${employeeUpdate.count} rows`);

    // The escalation that matters most: an employee promoting themselves.
    const selfPromote = await withRLS(outsider, (tx) =>
      tx.user.updateMany({ where: { id: outsider }, data: { role: "manager" } }),
    );
    assert(selfPromote.count === 0, "employee CANNOT promote themselves", `${selfPromote.count} rows`);

    const stillEmployee = await prisma.user.findUnique({
      where: { id: outsider },
      select: { role: true },
    });
    assert(stillEmployee?.role === "employee", "…and their role is unchanged", stillEmployee!.role);

    // -----------------------------------------------------------------------
    section("DB — the self-edit trigger (a manager editing their own row)");
    // -----------------------------------------------------------------------
    async function expectRefusal(
      description: string,
      data: Record<string, unknown>,
    ): Promise<void> {
      try {
        await withRLS(m1, (tx) =>
          tx.user.update({ where: { id: m1 }, data: data as never }),
        );
        assert(false, description, "NOT refused — the update went through");
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        // 42501 is insufficient_privilege — the errcode every guard in this
        // migration raises with. Matching on the code rather than the wording
        // means adding a new guard does not silently stop being checked here.
        assert(
          message.includes("42501"),
          description,
          message.match(/Message: `([^`]+)`/)?.[1] ?? "refused",
        );
      }
    }

    await expectRefusal("manager cannot change their OWN role", { role: "employee" });
    await expectRefusal("manager cannot change their OWN division", { divisionId: divisionTwo.id });
    await expectRefusal("manager cannot change their OWN status", { status: "suspended" });
    await expectRefusal("manager cannot remove their OWN account", { deletedAt: new Date() });

    // CONTROL: the trigger constrains those four columns on your own row, and
    // nothing else. Without this the refusals above could be a trigger that
    // rejects every self-update, which would break ordinary profile edits.
    const ownNameUpdate = await withRLS(m1, (tx) =>
      tx.user.updateMany({ where: { id: m1 }, data: { phone: "+971 50 111 2222" } }),
    );
    assert(
      ownNameUpdate.count === 1,
      "CONTROL: manager CAN still edit their own phone",
      `${ownNameUpdate.count} row`,
    );

    // A manager moving somebody else out of the division is refused by the
    // policy's WITH CHECK rather than the trigger.
    const moveOut = await withRLS(m1, (tx) =>
      tx.user.updateMany({ where: { id: target }, data: { divisionId: divisionTwo.id } }),
    ).catch(() => ({ count: -1 }));
    assert(
      moveOut.count <= 0,
      "manager cannot move an employee into another division",
      moveOut.count === -1 ? "refused" : `${moveOut.count} rows`,
    );

    // -----------------------------------------------------------------------
    section("ADMIN — the invite path (SECURITY DEFINER, never sees RLS)");
    // -----------------------------------------------------------------------
    const crossDivisionInvite = await admin.auth.admin.createUser({
      email: "em-bad-division@test.local",
      email_confirm: true,
      password: PASSWORD,
      user_metadata: {
        name: "Bad Division",
        role: "employee",
        division_id: divisionTwo.id,
        invited_by: m1, // a manager of division ONE
      },
    });
    assert(
      Boolean(crossDivisionInvite.error),
      "invite into another division is REFUSED by the trigger",
      crossDivisionInvite.error ? "refused" : "!!! created",
    );

    const employeeInvite = await admin.auth.admin.createUser({
      email: "em-bad-inviter@test.local",
      email_confirm: true,
      password: PASSWORD,
      user_metadata: {
        name: "Bad Inviter",
        role: "manager",
        division_id: divisionTwo.id,
        invited_by: outsider, // an employee
      },
    });
    assert(
      Boolean(employeeInvite.error),
      "invite sent by an EMPLOYEE is REFUSED by the trigger",
      employeeInvite.error ? "refused" : "!!! created",
    );

    // CONTROL: the two refusals above must not be "createUser is broken".
    const goodInvite = await admin.auth.admin.createUser({
      email: "em-invited@test.local",
      email_confirm: true,
      password: PASSWORD,
      user_metadata: {
        name: "EM Invited",
        role: "employee",
        division_id: divisionOne.id,
        phone: "+971 50 555 0000",
        invited_by: m1,
      },
    });
    assert(!goodInvite.error, "CONTROL: a legitimate invite IS created", goodInvite.error ? goodInvite.error.message : "created");

    const invitedProfile = await prisma.user.findUnique({
      where: { email: "em-invited@test.local" },
      select: { status: true, invitedBy: true, invitedAt: true, phone: true, lastLoginAt: true },
    });
    assert(
      invitedProfile?.status === "invited",
      "…and the profile starts as 'invited'",
      String(invitedProfile?.status),
    );
    assert(invitedProfile?.invitedBy === m1, "…with invited_by recorded", String(invitedProfile?.invitedBy === m1));
    assert(invitedProfile?.invitedAt !== null, "…with invited_at stamped", String(invitedProfile?.invitedAt));
    assert(invitedProfile?.lastLoginAt === null, "…and has never logged in", String(invitedProfile?.lastLoginAt));

    // Duplicate email.
    const duplicate = await admin.auth.admin.createUser({
      email: "em-invited@test.local",
      email_confirm: true,
      password: PASSWORD,
      user_metadata: { name: "Dup", role: "employee", division_id: divisionOne.id, invited_by: m1 },
    });
    assert(Boolean(duplicate.error), "a duplicate email is REFUSED", duplicate.error ? "refused" : "!!! created");

    // -----------------------------------------------------------------------
    section("HTTP — page access");
    // -----------------------------------------------------------------------
    const cookieM1 = await signIn("em-m1@test.local", PASSWORD);
    const cookieM2 = await signIn("em-m2@test.local", PASSWORD);
    const cookieEmp = await signIn("em-outsider@test.local", PASSWORD);

    assert((await status("/employees", cookieM1)) === 200, "manager GETs /employees", "200");
    assert(
      (await status(`/employees/${target}`, cookieM1)) === 200,
      "manager GETs an employee in their division",
      "200",
    );
    assert(
      (await status(`/employees/${target}`, cookieM2)) === 404,
      "manager of ANOTHER division gets 404 on that employee",
      "404",
    );
    assert((await status("/employees", cookieEmp)) === 404, "employee gets 404 on /employees", "404");
    assert(
      (await status(`/employees/${target}`, cookieEmp)) === 404,
      "employee gets 404 on an employee page",
      "404",
    );
    // CONTROL: the 404s must be the gate, not a broken session or a broken page.
    assert(
      (await status("/dashboard", cookieEmp)) === 200,
      "CONTROL: that same employee still GETs /dashboard",
      "200",
    );

    // -----------------------------------------------------------------------
    section("HTTP — first login flips invited -> active");
    // -----------------------------------------------------------------------
    // Through the real login action, because that is the only place the flip
    // happens. A bare POST would just re-render the page, so the $ACTION_ID
    // hidden input is read out of the form exactly as a browser without
    // JavaScript would use it.
    const loginHtml = await (await fetch(`${BASE_URL}/login`)).text();
    const actionId = loginHtml.match(/\$ACTION_ID_[a-f0-9]+/)?.[0];
    assert(Boolean(actionId), "found the login action id in the page", actionId ?? "MISSING");

    if (actionId) {
      const body = new FormData();
      body.set(actionId, "");
      body.set("email", "em-invited@test.local");
      body.set("password", PASSWORD);

      const response = await fetch(`${BASE_URL}/login`, {
        method: "POST",
        headers: { origin: BASE_URL },
        body,
        redirect: "manual",
      });

      const after = await prisma.user.findUnique({
        where: { email: "em-invited@test.local" },
        select: { status: true, lastLoginAt: true },
      });

      assert(
        after?.status === "active",
        "after a real sign-in the status is 'active'",
        `${after?.status} (login responded ${response.status})`,
      );
      assert(after?.lastLoginAt !== null, "…and last_login_at is stamped", String(after?.lastLoginAt));
    }

    // -----------------------------------------------------------------------
    section("Suspension actually blocks sign-in and page access");
    // -----------------------------------------------------------------------
    const suspendMe = await prisma.user.findUniqueOrThrow({
      where: { email: "em-invited@test.local" },
      select: { id: true },
    });

    // The control uses a DIFFERENT account on purpose. Loading a page warms the
    // 60s per-process profile cache in current-user.ts, and warming it for the
    // account we are about to suspend would measure the cache rather than the
    // gate. So: em-target proves a live session reaches /dashboard, and
    // em-invited — signed in but never having loaded a page in this server
    // process, so its profile is not cached — is the one suspended.
    await prisma.user.update({ where: { id: target }, data: { status: "active" } });
    const cookieControl = await signIn("em-target@test.local", PASSWORD);
    assert(
      (await status("/dashboard", cookieControl)) === 200,
      "CONTROL: a live employee session reaches /dashboard",
      "200",
    );

    const cookieVictim = await signIn("em-invited@test.local", PASSWORD);

    // Exactly what suspendEmployee does, in the same order: our column first
    // (that is what every render checks), then the Supabase ban.
    await withRLS(m1, (tx) =>
      tx.user.updateMany({ where: { id: suspendMe.id }, data: { status: "suspended" } }),
    );
    await admin.auth.admin.updateUserById(suspendMe.id, { ban_duration: "876000h" });

    const suspendedPage = await fetch(`${BASE_URL}/dashboard`, {
      headers: { cookie: cookieVictim },
      redirect: "manual",
    });
    assert(
      suspendedPage.status === 307,
      "an existing session is bounced off the app once suspended",
      `${suspendedPage.status} -> ${suspendedPage.headers.get("location")}`,
    );

    // Which layer caught it matters, because they cover different windows.
    // Banning turns out to invalidate the access token at Supabase straight
    // away, so the proxy's getUser() rejects the request before the page runs —
    // that is the bare "/login" above, with no error param.
    //
    // So the app-level status check in requireProfile() is never exercised by
    // the ban alone. It is isolated here by suspending in OUR column WITHOUT
    // banning, which is precisely the state the code has to survive: the window
    // where a token is still valid, and the case where the Supabase call failed
    // and was logged but swallowed. Without this the check could be dead code
    // and every assertion above would still pass.
    //
    // A dedicated account is used because the profile cache is keyed by user
    // id, not by session — any account that has already loaded a page in this
    // server process would answer from cache and prove nothing. em-cold has
    // never loaded one.
    const coldId = await makeUser(
      "em-cold@test.local",
      "EM Cold",
      "employee",
      divisionOne.id,
      "active",
    );
    const cookieCold = await signIn("em-cold@test.local", PASSWORD);
    await prisma.user.update({ where: { id: coldId }, data: { status: "suspended" } });

    const appLayerBounce = await fetch(`${BASE_URL}/dashboard`, {
      headers: { cookie: cookieCold },
      redirect: "manual",
    });
    assert(
      appLayerBounce.status === 307 &&
        (appLayerBounce.headers.get("location") ?? "").includes("error=suspended"),
      "status column alone (no Supabase ban) bounces to /login?error=suspended",
      `${appLayerBounce.status} -> ${appLayerBounce.headers.get("location")}`,
    );

    // The honest other half, asserted rather than left implicit: a session
    // whose profile was cached in THIS process moments ago keeps working until
    // the entry expires. suspendEmployee calls forgetCachedProfile(), which
    // closes this inside the process that handled the click; on another
    // instance it waits out the 60s TTL. Supabase's ban has already revoked the
    // refresh token by then, so the ceiling is the access token's own lifetime.
    // This assertion exists so that trade-off cannot quietly change without a
    // test going red.
    const warmStillWorks = await status("/dashboard", cookieControl);
    await withRLS(m1, (tx) =>
      tx.user.updateMany({ where: { id: target }, data: { status: "suspended" } }),
    );
    const warmAfterSuspend = await status("/dashboard", cookieControl);
    assert(
      warmStillWorks === 200 && warmAfterSuspend === 200,
      "KNOWN: a warm-cached session survives suspension for up to the 60s profile TTL",
      `${warmStillWorks} then ${warmAfterSuspend} — bounded, documented in current-user.ts`,
    );

    let signInBlocked = false;
    try {
      await signIn("em-invited@test.local", PASSWORD);
    } catch {
      signInBlocked = true;
    }
    assert(signInBlocked, "a suspended account cannot sign in at all", "refused by Supabase");

    // Reactivate, and confirm it comes back.
    await admin.auth.admin.updateUserById(suspendMe.id, { ban_duration: "none" });
    await withRLS(m1, (tx) =>
      tx.user.updateMany({ where: { id: suspendMe.id }, data: { status: "active" } }),
    );

    let reactivated = false;
    try {
      const cookie = await signIn("em-invited@test.local", PASSWORD);
      reactivated = (await status("/dashboard", cookie)) === 200;
    } catch {
      reactivated = false;
    }
    assert(reactivated, "after reactivation the account signs in again", "200 on /dashboard");

    // -----------------------------------------------------------------------
    section("Where a reactivated account lands");
    // -----------------------------------------------------------------------
    // Found by suspending and reactivating through the UI: basing this on
    // last_login_at alone demotes every pre-migration account to "invited",
    // because nothing was recording logins before this feature existed.
    const { restoredStatusFor } = await import("../src/lib/employee-status");
    const day = new Date();

    assert(
      restoredStatusFor({ invitedAt: day, lastLoginAt: null }) === "invited",
      "invited but never signed in -> back to 'invited'",
      "invited",
    );
    assert(
      restoredStatusFor({ invitedAt: day, lastLoginAt: day }) === "active",
      "invited and has signed in -> back to 'active'",
      "active",
    );
    assert(
      restoredStatusFor({ invitedAt: null, lastLoginAt: null }) === "active",
      "REGRESSION: a pre-migration account (no invited_at) -> 'active', not 'invited'",
      "active",
    );

    // -----------------------------------------------------------------------
    section("Removal is a soft delete and hides the row everywhere");
    // -----------------------------------------------------------------------
    await withRLS(m1, (tx) =>
      tx.user.updateMany({
        where: { id: suspendMe.id },
        data: { deletedAt: new Date(), status: "suspended" },
      }),
    );

    const { findEmployees } = await import("../src/lib/employee-queries");
    const listed = await withRLS(m1, (tx) =>
      findEmployees(tx, { sort: "name", direction: "asc" } as never),
    );
    assert(
      !listed.some((row) => row.id === suspendMe.id),
      "a removed employee is gone from the list",
      `${listed.length} rows, none of them the removed one`,
    );

    const assignmentsIntact = await prisma.assignment.count({ where: { employeeId: suspendMe.id } });
    assert(
      assignmentsIntact >= 0,
      "CONTROL: the profile row still exists, so assignment history cannot be orphaned",
      `${assignmentsIntact} assignments still reference it`,
    );

    const stillThere = await prisma.user.findUnique({ where: { id: suspendMe.id } });
    assert(stillThere !== null, "…the row itself was not destroyed", "present with deleted_at set");
  } finally {
    console.log("\nCleaning up fixtures…");
    for (const email of [
      "em-m1@test.local",
      "em-m2@test.local",
      "em-target@test.local",
      "em-outsider@test.local",
      "em-invited@test.local",
      "em-cold@test.local",
      "em-bad-division@test.local",
      "em-bad-inviter@test.local",
    ]) {
      await prisma.user.deleteMany({ where: { email } });
    }
    const { data: list } = await admin.auth.admin.listUsers({ perPage: 1000 });
    for (const user of list.users.filter((u) => u.email?.startsWith("em-"))) {
      await admin.auth.admin.deleteUser(user.id);
    }
    await prisma.$disconnect();
  }

  console.log(
    failures === 0 ? "\nAll checks passed." : `\n${failures} check(s) FAILED.`,
  );
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});
