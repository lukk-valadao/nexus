class QRManager {
  constructor({ ttlSeconds = 60 } = {}) {
    this.qr = null;
    this.setAt = null;
    this.ttlMs = ttlSeconds * 1000;
  }

  setCurrentQR(qr) {
    this.qr = qr;
    this.setAt = new Date();
  }

  getCurrentQR() {
    if (this.isExpired()) {
      this.clearQR();
      return null;
    }
    return this.qr;
  }

  clearQR() {
    this.qr = null;
    this.setAt = null;
  }

  isExpired() {
    if (!this.qr || !this.setAt) {
      return true;
    }
    const diffMs = Date.now() - this.setAt.getTime();
    return diffMs > this.ttlMs;
  }

  getExpiresAt() {
    if (!this.qr || !this.setAt) return null;
    return new Date(this.setAt.getTime() + this.ttlMs);
  }

  getRemainingSeconds() {
    if (this.isExpired()) return 0;
    const diffMs = Date.now() - this.setAt.getTime();
    return Math.max(0, Math.ceil((this.ttlMs - diffMs) / 1000));
  }
}

module.exports = QRManager;
