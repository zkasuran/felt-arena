// SPDX-License-Identifier: LicenseRef-zkasuran-SAND-1.0
export class Fault extends Error {
  constructor(status, message) { super(message); this.status = status; }
}
