// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { DatabaseSync } from 'node:sqlite';

export class Store {
  constructor(path) {
    this.db = new DatabaseSync(path);
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS tables (id TEXT PRIMARY KEY, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS sessions (did TEXT PRIMARY KEY, token TEXT UNIQUE NOT NULL, expires INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS receipts (id TEXT PRIMARY KEY, table_id TEXT NOT NULL, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS receipts_by_table ON receipts(table_id);
      CREATE TABLE IF NOT EXISTS ranks (
        did TEXT PRIMARY KEY, name TEXT NOT NULL, hands INTEGER NOT NULL, wins INTEGER NOT NULL, net INTEGER NOT NULL
      );
    `);
  }

  load(id) {
    const row = this.db.prepare('SELECT data FROM tables WHERE id = ?').get(id);
    return row ? JSON.parse(row.data) : null;
  }

  save(id, table, receipt) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT OR REPLACE INTO tables VALUES (?, ?)').run(id, JSON.stringify(table));
      if (receipt) {
        this.db.prepare('INSERT INTO receipts VALUES (?, ?, ?)').run(receipt.id, id, JSON.stringify(receipt));
        this.db.prepare(`DELETE FROM receipts WHERE table_id = ? AND rowid < coalesce((
          SELECT rowid FROM receipts WHERE table_id = ? ORDER BY rowid DESC LIMIT 1 OFFSET 499), 0)`).run(id, id);
        if (id === 'testnet') {
          const update = this.db.prepare(`INSERT INTO ranks VALUES (?, ?, 1, ?, ?)
            ON CONFLICT(did) DO UPDATE SET name=excluded.name, hands=hands+1, wins=wins+excluded.wins, net=net+excluded.net`);
          receipt.players.forEach(({ did, name }, i) => update.run(did, name, Number(receipt.result.winner === i), receipt.result.net[i]));
          this.db.exec(`DELETE FROM ranks WHERE did IN (
            SELECT did FROM ranks ORDER BY hands DESC, did LIMIT -1 OFFSET 5000)`);
        }
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  sessions(did, token, expires) {
    this.db.prepare('DELETE FROM sessions WHERE expires < ?').run(Date.now());
    this.db.prepare(`DELETE FROM sessions WHERE did IN (
      SELECT did FROM sessions ORDER BY expires DESC LIMIT -1 OFFSET 4095)`).run();
    this.db.prepare('INSERT OR REPLACE INTO sessions VALUES (?, ?, ?)').run(did, token, expires);
  }

  seatToken(token, now) {
    const row = this.db.prepare('SELECT did FROM sessions WHERE token = ? AND expires > ?').get(token, now);
    return row?.did ?? null;
  }

  receipt(id) {
    const row = this.db.prepare('SELECT data FROM receipts WHERE id = ?').get(id);
    return row ? JSON.parse(row.data) : null;
  }

  recent(id) {
    return this.db.prepare('SELECT data FROM receipts WHERE table_id = ? ORDER BY rowid DESC LIMIT 12').all(id)
      .map(({ data }) => {
        const { id: hand, players, result, checkpoint } = JSON.parse(data);
        return { id: hand, players, result, checkpoint };
      });
  }

  rankings() {
    return this.db.prepare('SELECT * FROM ranks ORDER BY net DESC, wins DESC, did LIMIT 100').all();
  }

  close() { this.db.close(); }
}
