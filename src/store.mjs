// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
import { DatabaseSync } from 'node:sqlite';
import { elo, RATING } from './formats.mjs';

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
      CREATE TABLE IF NOT EXISTS pools (id TEXT PRIMARY KEY, code TEXT UNIQUE NOT NULL, data TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS events (id TEXT PRIMARY KEY, pool TEXT NOT NULL, status TEXT NOT NULL, data TEXT NOT NULL);
      CREATE INDEX IF NOT EXISTS events_by_pool ON events(pool, status);
      CREATE INDEX IF NOT EXISTS events_by_status ON events(status);
      CREATE TABLE IF NOT EXISTS ladder_queue (pool TEXT, did TEXT, data TEXT NOT NULL, PRIMARY KEY(pool,did));
      CREATE TABLE IF NOT EXISTS club_nonces (did TEXT, nonce TEXT, expires INTEGER, PRIMARY KEY(did,nonce));
      CREATE TABLE IF NOT EXISTS ladder (
        pool TEXT NOT NULL, did TEXT NOT NULL, name TEXT NOT NULL, rating INTEGER NOT NULL, played INTEGER NOT NULL,
        wins INTEGER NOT NULL, PRIMARY KEY (pool, did)
      );
      CREATE TABLE IF NOT EXISTS standings (
        pool TEXT NOT NULL, did TEXT NOT NULL, name TEXT NOT NULL, events INTEGER NOT NULL, points INTEGER NOT NULL,
        firsts INTEGER NOT NULL, cashes INTEGER NOT NULL, PRIMARY KEY (pool, did)
      );
    `);
  }

  pools() {
    return this.db.prepare('SELECT data FROM pools').all().map(({ data }) => JSON.parse(data));
  }

  savePool(pool) {
    this.db.prepare('INSERT OR REPLACE INTO pools VALUES (?, ?, ?)').run(pool.id, pool.code, JSON.stringify(pool));
  }

  activeEvents() {
    return this.db.prepare("SELECT data FROM events WHERE status != 'complete' AND status != 'cancelled'").all()
      .map(({ data }) => JSON.parse(data));
  }

  queuedEntries() {
    return this.db.prepare('SELECT data FROM ladder_queue ORDER BY rowid').all().map(({data}) => JSON.parse(data));
  }

  saveQueue(entry) {
    this.db.prepare('INSERT INTO ladder_queue VALUES (?,?,?) ON CONFLICT(pool,did) DO UPDATE SET data=excluded.data')
      .run(entry.pool, entry.did, JSON.stringify(entry));
  }

  removeQueue(pool, did) {
    this.db.prepare('DELETE FROM ladder_queue WHERE pool=? AND did=?').run(pool, did);
  }

  event(id) {
    const row = this.db.prepare('SELECT data FROM events WHERE id = ?').get(id);
    return row ? JSON.parse(row.data) : null;
  }

  finishedEvents(pool, limit = 12) {
    return this.db.prepare("SELECT data FROM events WHERE pool = ? AND status = 'complete' ORDER BY rowid DESC LIMIT ?")
      .all(pool, limit).map(({ data }) => JSON.parse(data));
  }

  // Event state, an optional hand receipt and an optional result commit in one transaction.
  saveEvent(event, receipt, result, matched = []) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      this.db.prepare('INSERT OR REPLACE INTO events VALUES (?, ?, ?, ?)').run(event.id, event.pool, event.status, JSON.stringify(event));
      for (const entry of matched) this.removeQueue(entry.pool, entry.did);
      if (receipt) this.db.prepare('INSERT INTO receipts VALUES (?, ?, ?)').run(receipt.id, event.id, JSON.stringify(receipt));
      if (result?.type === 'ladder') {
        const read = this.db.prepare('SELECT rating FROM ladder WHERE pool = ? AND did = ?');
        const [a, b] = [result.winner, result.loser].map(({ did }) => read.get(result.pool, did)?.rating ?? RATING);
        const update = this.db.prepare(`INSERT INTO ladder VALUES (?, ?, ?, ?, 1, ?)
          ON CONFLICT(pool, did) DO UPDATE SET name=excluded.name, rating=excluded.rating, played=played+1, wins=wins+excluded.wins`);
        update.run(result.pool, result.winner.did, result.winner.name, elo(a, b, 1), 1);
        update.run(result.pool, result.loser.did, result.loser.name, elo(b, a, 0), 0);
      } else if (result?.type === 'standings') {
        const update = this.db.prepare(`INSERT INTO standings VALUES (?, ?, ?, 1, ?, ?, ?)
          ON CONFLICT(pool, did) DO UPDATE SET name=excluded.name, events=events+1, points=points+excluded.points,
          firsts=firsts+excluded.firsts, cashes=cashes+excluded.cashes`);
        for (const row of result.rows) {
          update.run(result.pool, row.did, row.name, row.points, Number(row.place === 1), Number(row.points > 0));
        }
      }
      if (event.status === 'complete' || event.status === 'cancelled') {
        this.db.prepare(`DELETE FROM events WHERE status IN ('complete', 'cancelled') AND rowid < coalesce((
          SELECT rowid FROM events WHERE status IN ('complete', 'cancelled') ORDER BY rowid DESC LIMIT 1 OFFSET 4999), 0)`).run();
        this.db.prepare(`DELETE FROM receipts WHERE table_id NOT IN ('testnet', 'practice') AND rowid < coalesce((
          SELECT rowid FROM receipts WHERE table_id NOT IN ('testnet', 'practice') ORDER BY rowid DESC LIMIT 1 OFFSET 49999), 0)`).run();
        for (const [table, activity] of [['ladder', 'played'], ['standings', 'events']]) {
          this.db.prepare(`DELETE FROM ${table} WHERE rowid IN (SELECT rowid FROM ${table} WHERE pool = ?
            ORDER BY ${activity} DESC, did LIMIT -1 OFFSET 5000)`).run(event.pool);
        }
      }
      this.db.exec('COMMIT');
    } catch (error) {
      this.db.exec('ROLLBACK');
      throw error;
    }
  }

  rating(pool, did) {
    return this.db.prepare('SELECT rating FROM ladder WHERE pool = ? AND did = ?').get(pool, did)?.rating ?? RATING;
  }

  ladder(pool, limit = 50) {
    return this.db.prepare('SELECT did, name, rating, played, wins FROM ladder WHERE pool = ? ORDER BY rating DESC, wins DESC, did LIMIT ?')
      .all(pool, limit);
  }

  standings(pool, limit = 50) {
    return this.db.prepare(`SELECT did, name, events, points, firsts, cashes FROM standings WHERE pool = ?
      ORDER BY points DESC, firsts DESC, events, did LIMIT ?`).all(pool, limit);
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
