export interface PaymentGateway {
  readonly origin: string;
  createCheckout(invoice: {
    student: string;
    schoolYear: string;
    amountPaise: number;
    currency: 'INR';
  }): Promise<string>;
}
