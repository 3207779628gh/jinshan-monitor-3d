// 登录、改密和管理员设置临时密码共用同一表单传输规则。
async function encryptLocalPassword(value) {
  const bytes = forge.util.encodeUtf8(value);
  if (bytes.length > 318) throw new Error("密码过长，请控制在 318 个 UTF-8 字节以内");
  const response = await fetch("/api/auth/login-key", { cache: "no-store" });
  if (!response.ok) throw new Error("无法读取登录公钥，请刷新页面后重试");
  const { public_key } = await response.json();
  const key = forge.pki.publicKeyFromPem(public_key);
  return forge.util.encode64(key.encrypt(bytes, "RSA-OAEP", {
    md: forge.md.sha256.create(),
    mgf1: { md: forge.md.sha256.create() },
  }));
}
