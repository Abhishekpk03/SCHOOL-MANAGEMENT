import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { parentAccounts, students } from './school.ts';
import { RequestError } from './auth.ts';
import { ensureDemoSchema, verifyPasswordHash } from './demo-seed.ts';

type Account = { id: string; name: string; active: number };
type DemoAccount = Pick<Account, 'id' | 'name'> & { mobile: string };
const demoMobiles = new Map<string, string>(parentAccounts.map(({ id, mobile }) => [id, mobile]));
const isDemoAccount = ({ id, mobile }: DemoAccount) => demoMobiles.get(id) === mobile;
export type ChildLink = { id: string; student: string; profile: number; health: number };

export function createParentStore(db: DatabaseSync) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS parent_accounts (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, mobile TEXT NOT NULL UNIQUE,
      active INTEGER NOT NULL CHECK (active IN (0, 1))
    );
    CREATE TABLE IF NOT EXISTS parent_links (
      id TEXT PRIMARY KEY, parent TEXT NOT NULL REFERENCES parent_accounts(id),
      student TEXT NOT NULL, profile INTEGER NOT NULL DEFAULT 0 CHECK (profile IN (0, 1)),
      health INTEGER NOT NULL DEFAULT 0 CHECK (health IN (0, 1)), UNIQUE(parent, student)
    );
    CREATE TABLE IF NOT EXISTS parent_migrations (name TEXT PRIMARY KEY);
  `);
  ensureDemoSchema(db);
  db.exec('BEGIN IMMEDIATE');
  try {
    if (!db.prepare("SELECT 1 FROM parent_migrations WHERE name = 'existing-demo-accounts'").get()) {
      const account = db.prepare('INSERT OR IGNORE INTO parent_accounts VALUES (?, ?, ?, ?)');
      const link = db.prepare('INSERT OR IGNORE INTO parent_links VALUES (?, ?, ?, 0, 0)');
      for (const parent of parentAccounts) {
        account.run(parent.id, parent.name, parent.mobile, Number(parent.active));
        if (students.some(student => student.id === parent.student)) link.run(randomUUID(), parent.id, parent.student);
      }
      db.prepare("INSERT INTO parent_migrations VALUES ('existing-demo-accounts')").run();
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }

  const byMobile = db.prepare('SELECT id, name, active FROM parent_accounts WHERE mobile = ?');
  const byEmail = db.prepare('SELECT a.id, a.name, a.active, c.password FROM parent_credentials c JOIN parent_accounts a ON a.id = c.parent_id WHERE lower(c.email) = lower(?)');
  const activeDemo = db.prepare('SELECT id, name, mobile FROM parent_accounts WHERE active=1 AND id=?');
  const activeAccounts = db.prepare('SELECT id, name, mobile FROM parent_accounts WHERE active=1 ORDER BY id');
  const byId = db.prepare('SELECT id, name, active FROM parent_accounts WHERE id = ?');
  const children = db.prepare('SELECT id, student, profile, health FROM parent_links WHERE parent = ? ORDER BY rowid');
  const directory = db.prepare('SELECT id, name, active FROM parent_accounts ORDER BY name');
  const grant = db.prepare(`INSERT INTO parent_links (id, parent, student, profile, health) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(parent, student) DO UPDATE SET profile=excluded.profile, health=excluded.health`);
  const revoke = db.prepare('DELETE FROM parent_links WHERE parent=? AND student=?');
  const linked = db.prepare('SELECT id, student, profile, health FROM parent_links WHERE parent = ? AND id = ?');

  return {
    byMobile: (mobile: string) => byMobile.get(mobile) as Account | undefined,
    byEmailPassword(email: string, password: string): Account | undefined {
      const row = byEmail.get(email.trim().toLowerCase()) as (Account & { password: string }) | undefined;
      if (!row || !row.active || !verifyPasswordHash(password, row.password)) return undefined;
      return { id: row.id, name: row.name, active: row.active };
    },
    demoAccount(id: string) {
      const row = activeDemo.get(id) as DemoAccount | undefined;
      return row && isDemoAccount(row) ? row : undefined;
    },
    demoAccounts: () => (activeAccounts.all() as DemoAccount[]).filter(isDemoAccount),
    account: (id: string) => byId.get(id) as Account | undefined,
    children: (id: string) => (children.all(id) as ChildLink[]).filter(row => students.some(student => student.id === row.student)),
    directory: () => (directory.all() as Account[]).map(row => ({
      ...row, links: (children.all(row.id) as ChildLink[]).map(({ id: _id, ...link }) => link)
    })),
    setLink(id: string, student: string, profile: boolean, health: boolean, remove: boolean) {
      if (!byId.get(id) || !students.some(pupil => pupil.id === student)) throw new RequestError(404, 'Choose an existing account and student.');
      if (remove) revoke.run(id, student);
      else grant.run(randomUUID(), id, student, Number(profile), Number(health));
    },
    child(id: string, selector: string) {
      const link = linked.get(id, selector) as ChildLink | undefined;
      if (!link || !students.some(student => student.id === link.student)) {
        throw new RequestError(404, 'This child is unavailable for your account.');
      }
      return link;
    }
  };
}
export type ParentStore = ReturnType<typeof createParentStore>;
