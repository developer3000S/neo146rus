export interface SubscriptionRecord {
  id: number;
  subscriptionId: string;
  email: string;
  status: string;
  expiryDate: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface PhoneSubscriptionRecord {
  phoneNumber: string;
  subscriptionId: number | null;
  rateLimit: number;
  createdAt: Date;
  updatedAt: Date;
}

interface RateLimitEntry {
  phoneNumber: string;
  sentAt: Date;
  expiry: Date;
}

class InMemoryStore {
  private nextSubscriptionPk = 1;
  private subscriptions: SubscriptionRecord[] = [];
  private phoneSubscriptions = new Map<string, PhoneSubscriptionRecord>();
  private messageRateLimits: RateLimitEntry[] = [];

  saveSubscription(
    subscriptionId: string,
    email: string,
    status: string,
    expiryDate: Date
  ): void {
    const now = new Date();
    this.subscriptions.push({
      id: this.nextSubscriptionPk++,
      subscriptionId,
      email,
      status,
      expiryDate,
      createdAt: now,
      updatedAt: now,
    });
  }

  updateSubscriptionStatus(subscriptionId: string, status: string): void {
    const now = new Date();
    for (const sub of this.subscriptions) {
      if (sub.subscriptionId === subscriptionId) {
        sub.status = status;
        sub.updatedAt = now;
      }
    }
  }

  linkPhoneToSubscription(phoneNumber: string, email: string): void {
    const matching = this.subscriptions
      .filter((s) => s.email === email && s.status === 'active')
      .sort((a, b) => b.expiryDate.getTime() - a.expiryDate.getTime());

    if (matching.length === 0) {
      throw new Error(`No active subscription found for email: ${email}`);
    }

    const sub = matching[0];
    const now = new Date();
    const existing = this.phoneSubscriptions.get(phoneNumber);
    if (existing) {
      existing.subscriptionId = sub.id;
      existing.updatedAt = now;
    } else {
      this.phoneSubscriptions.set(phoneNumber, {
        phoneNumber,
        subscriptionId: sub.id,
        rateLimit: 5,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  updateRateLimitForPhone(phoneNumber: string, limit: number): void {
    const now = new Date();
    const existing = this.phoneSubscriptions.get(phoneNumber);
    if (existing) {
      existing.rateLimit = limit;
      existing.updatedAt = now;
    } else {
      this.phoneSubscriptions.set(phoneNumber, {
        phoneNumber,
        subscriptionId: null,
        rateLimit: limit,
        createdAt: now,
        updatedAt: now,
      });
    }
  }

  checkRateLimit(phoneNumber: string): boolean {
    this.cleanupExpiredRateLimitEntries();

    const phoneSub = this.phoneSubscriptions.get(phoneNumber);
    const rateLimit = phoneSub?.rateLimit ?? 5;

    const oneHourAgo = Date.now() - 60 * 60 * 1000;
    const count = this.messageRateLimits.filter(
      (entry) =>
        entry.phoneNumber === phoneNumber &&
        entry.sentAt.getTime() > oneHourAgo
    ).length;

    if (count < rateLimit) {
      const now = new Date();
      this.messageRateLimits.push({
        phoneNumber,
        sentAt: now,
        expiry: new Date(now.getTime() + 24 * 60 * 60 * 1000),
      });
      return true;
    }

    return false;
  }

  cleanupExpiredRateLimitEntries(): void {
    const now = Date.now();
    this.messageRateLimits = this.messageRateLimits.filter(
      (entry) => entry.expiry.getTime() >= now
    );
  }

  purgeOldMessageData(): void {
    const twentyFourHoursAgo = Date.now() - 24 * 60 * 60 * 1000;
    this.messageRateLimits = this.messageRateLimits.filter(
      (entry) => entry.sentAt.getTime() >= twentyFourHoursAgo
    );
  }
}

export const store = new InMemoryStore();
