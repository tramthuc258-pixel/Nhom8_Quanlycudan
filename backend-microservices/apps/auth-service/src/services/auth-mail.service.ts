import { Injectable, ServiceUnavailableException } from "@nestjs/common";
import nodemailer, { type Transporter } from "nodemailer";

@Injectable()
export class AuthMailService {
  private readonly transporter: Transporter | null;

  constructor() {
    const host = process.env.SMTP_HOST?.trim();
    const user = process.env.SMTP_USER?.trim();
    const pass = process.env.SMTP_PASSWORD;

    this.transporter =
      host && user && pass
        ? nodemailer.createTransport({
            host,
            port: Number(process.env.SMTP_PORT ?? 587),
            secure: process.env.SMTP_SECURE === "true",
            auth: { user, pass },
          })
        : null;
  }

  async sendStaffInvitation(
    email: string,
    name: string,
    password: string,
    roleName: string,
  ): Promise<boolean> {
    if (!this.transporter) {
      if (process.env.NODE_ENV === "production")
        throw new ServiceUnavailableException(
          "Dịch vụ gửi email chưa được cấu hình.",
        );
      return false;
    }
    await this.transporter.sendMail({
      from: process.env.SMTP_FROM?.trim() || process.env.SMTP_USER,
      to: email,
      subject: "Tài khoản nhân viên Homie",
      text: `Xin chào ${name},\nTài khoản ${roleName}: ${email}\nMật khẩu tạm: ${password}\nVui lòng đổi mật khẩu khi đăng nhập lần đầu.`,
    });
    return true;
  }

  async sendPasswordResetCode(email: string, code: string): Promise<boolean> {
    if (!this.transporter) {
      if (process.env.NODE_ENV === "production") {
        throw new ServiceUnavailableException(
          "Dịch vụ gửi email chưa được cấu hình.",
        );
      }
      return false;
    }

    await this.transporter.sendMail({
      from: process.env.SMTP_FROM?.trim() || process.env.SMTP_USER,
      to: email,
      subject: "Mã đặt lại mật khẩu Homie",
      text: `Mã đặt lại mật khẩu Homie của bạn là ${code}. Mã có hiệu lực trong 15 phút.`,
      html: `<p>Mã đặt lại mật khẩu Homie của bạn là:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>Mã có hiệu lực trong 15 phút. Nếu bạn không yêu cầu, hãy bỏ qua email này.</p>`,
    });
    return true;
  }

  async sendRegistrationVerificationCode(
    email: string,
    code: string,
  ): Promise<boolean> {
    if (!this.transporter) {
      if (process.env.NODE_ENV === "production") {
        throw new ServiceUnavailableException(
          "Dịch vụ gửi email chưa được cấu hình.",
        );
      }
      return false;
    }

    await this.transporter.sendMail({
      from: process.env.SMTP_FROM?.trim() || process.env.SMTP_USER,
      to: email,
      subject: "Mã xác minh đăng ký Homie",
      text: `Mã xác minh đăng ký Homie của bạn là ${code}. Mã có hiệu lực trong 15 phút.`,
      html: `<p>Chào mừng bạn đến với Homie.</p><p>Mã xác minh đăng ký của bạn là:</p><p style="font-size:28px;font-weight:700;letter-spacing:6px">${code}</p><p>Mã có hiệu lực trong 15 phút. Nếu bạn không thực hiện đăng ký, hãy bỏ qua email này.</p>`,
    });
    return true;
  }
}
