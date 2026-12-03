'use strict';

const { execFileSync } = require('node:child_process');

// 使用服务所在 Windows 机器的 DPAPI 解密，密文路径由部署配置指定。
function loadChatKey(file) {
  if (!file) return '';
  try {
    return execFileSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', `
      $ErrorActionPreference = 'Stop'
      Add-Type -AssemblyName System.Security
      $bytes = [IO.File]::ReadAllBytes($env:BANNER_DPAPI_PATH)
      $secret = [Security.Cryptography.ProtectedData]::Unprotect($bytes, $null, [Security.Cryptography.DataProtectionScope]::LocalMachine)
      [Console]::Write([Text.Encoding]::UTF8.GetString($secret))
    `], { env: { ...process.env, BANNER_DPAPI_PATH: file }, windowsHide: true,
      encoding: 'utf8', timeout: 5000, stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    console.warn('[chat] 无法读取已加密的客服密钥');
    return '';
  }
}

module.exports = { loadChatKey };
