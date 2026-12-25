#Requires -RunAsAdministrator
<#
  社区老年人健康随访管理系统 - Windows VPS 一键部署脚本
  功能：
    1. 启用 SQL Server TCP/IP 并固定端口 1433
    2. 开启混合身份验证模式，启用 sa 并设置密码
    3. 重启 SQL Server 服务
    4. 创建 ElderlyFollowUpDB 数据库并导入 schema.sql
    5. 生成 app\.env（默认 SQL Server 模式 + 0.0.0.0 监听）
    6. 放行 Windows 防火墙 TCP 3000 端口
    7. 执行 npm install 并启动服务
#>

param(
  [string]$SaPassword = "",
  [int]$AppPort = 3000,
  [switch]$LoadTestData
)

$ErrorActionPreference = "Stop"
$RootDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$AppDir = Join-Path $RootDir "app"
$SchemaPath = Join-Path $RootDir "schema.sql"
$TestDataPath = Join-Path $RootDir "test_data.sql"

Write-Host "=== 社区老年人健康随访管理系统 · Windows VPS 一键部署 ===" -ForegroundColor Cyan

if ([string]::IsNullOrWhiteSpace($SaPassword)) {
  $SaPassword = Read-Host "请设置 SQL Server sa 登录密码（建议 8 位以上含字母数字）"
  if ([string]::IsNullOrWhiteSpace($SaPassword)) {
    throw "sa 密码不能为空。"
  }
}

# 1. 查找 SQL Server 实例注册表路径并启用 TCP/IP + 固定端口 1433
Write-Host "`n[1/6] 配置 SQL Server TCP/IP 与 1433 端口..." -ForegroundColor Yellow
$sqlService = Get-Service -Name "MSSQLSERVER" -ErrorAction SilentlyContinue
if (-not $sqlService) {
  $sqlService = Get-Service | Where-Object { $_.Name -like "MSSQL$*" } | Select-Object -First 1
}
if (-not $sqlService) {
  throw "未检测到本机 SQL Server 服务，请先确认 SQL Server 已安装。"
}

$instReg = Get-ChildItem "HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server\Instance Names\SQL" -ErrorAction SilentlyContinue
$instNames = (Get-ItemProperty "HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server\Instance Names\SQL" -ErrorAction SilentlyContinue)
$instId = $null
if ($instNames) {
  $svcKey = if ($sqlService.Name -eq "MSSQLSERVER") { "MSSQLSERVER" } else { $sqlService.Name -replace '^MSSQL\$', '' }
  $instId = $instNames.$svcKey
}

if ($instId) {
  $tcpBase = "HKLM:\SOFTWARE\Microsoft\Microsoft SQL Server\$instId\MSSQLServer\SuperSocketNetLib\Tcp"
  $ipAll = Join-Path $tcpBase "IPAll"
  if (Test-Path $tcpBase) {
    Set-ItemProperty -Path $tcpBase -Name "Enabled" -Value 1
    Set-ItemProperty -Path $ipAll -Name "TcpDynamicPorts" -Value ""
    Set-ItemProperty -Path $ipAll -Name "TcpPort" -Value "1433"
    Write-Host "已启用 TCP/IP 并固定端口 1433（实例：$instId）" -ForegroundColor Green
  }
} else {
  Write-Host "提示：未能自动定位注册表实例，请确认已在 SQL Server 配置管理器中开启 TCP/IP 1433。" -ForegroundColor DarkYellow
}

# 确保服务运行中以便执行 sqlcmd
if ($sqlService.Status -ne "Running") {
  Start-Service -Name $sqlService.Name
}

# 2. 开启混合认证模式并启用 sa 账号
Write-Host "`n[2/6] 开启 SQL Server 混合认证并启用 sa 账号..." -ForegroundColor Yellow
$escapedPwd = $SaPassword.Replace("'", "''")
$authSql = @"
EXEC xp_instance_regwrite N'HKEY_LOCAL_MACHINE', N'Software\Microsoft\MSSQLServer\MSSQLServer', N'LoginMode', REG_DWORD, 2;
ALTER LOGIN sa ENABLE;
ALTER LOGIN sa WITH PASSWORD = N'$escapedPwd', CHECK_POLICY = OFF;
"@
& sqlcmd -S "localhost" -E -Q $authSql
if ($LASTEXITCODE -ne 0) { throw "配置混合认证与 sa 密码失败。" }

# 3. 重启 SQL Server 服务使端口与混合认证生效
Write-Host "`n[3/6] 重启 SQL Server 服务..." -ForegroundColor Yellow
Restart-Service -Name $sqlService.Name -Force
Start-Sleep -Seconds 3

# 4. 创建数据库并导入 schema.sql
Write-Host "`n[4/6] 创建 ElderlyFollowUpDB 并导入 schema.sql..." -ForegroundColor Yellow
& sqlcmd -S "localhost" -E -Q "IF DB_ID(N'ElderlyFollowUpDB') IS NULL CREATE DATABASE ElderlyFollowUpDB;"
if ($LASTEXITCODE -ne 0) { throw "创建数据库失败。" }

& sqlcmd -S "localhost" -E -d "ElderlyFollowUpDB" -i $SchemaPath
if ($LASTEXITCODE -ne 0) { throw "导入 schema.sql 失败。" }

if ($LoadTestData -and (Test-Path $TestDataPath)) {
  Write-Host "正在导入测试数据 test_data.sql..." -ForegroundColor Yellow
  & sqlcmd -S "localhost" -E -d "ElderlyFollowUpDB" -i $TestDataPath
}

# 5. 生成 app\.env 文件
Write-Host "`n[5/6] 写入 app\.env 配置文件..." -ForegroundColor Yellow
$envContent = @"
HOST=0.0.0.0
PORT=$AppPort
APP_MODE=sqlserver

DB_HOST=127.0.0.1
DB_PORT=1433
DB_USER=sa
DB_PASSWORD=$SaPassword
DB_NAME=ElderlyFollowUpDB
DB_ENCRYPT=false
DB_TRUST_CERT=true
"@
[System.IO.File]::WriteAllText((Join-Path $AppDir ".env"), $envContent, (New-Object System.Text.UTF8Encoding $false))

# 6. 放行 Windows 防火墙端口并安装 Node 依赖
Write-Host "`n[6/6] 放行防火墙端口 $AppPort 并安装 Node.js 依赖..." -ForegroundColor Yellow
$ruleName = "ElderlyFollowUpSystem-Port-$AppPort"
if (-not (Get-NetFirewallRule -DisplayName $ruleName -ErrorAction SilentlyContinue)) {
  New-NetFirewallRule -DisplayName $ruleName -Direction Inbound -Protocol TCP -LocalPort $AppPort -Action Allow | Out-Null
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  Write-Host "`n未检测到 Node.js！请先在 VPS 安装 Node.js LTS (https://nodejs.org/)，安装完成后在 $AppDir 运行 npm install && npm start。" -ForegroundColor Red
  exit 1
}

Push-Location $AppDir
try {
  npm install
  Write-Host "`n=== 部署完成！正在启动服务（http://0.0.0.0:$AppPort）===" -ForegroundColor Green
  Write-Host "请确保云服务商安全组已放行 TCP $AppPort 端口。" -ForegroundColor Cyan
  npm start
} finally {
  Pop-Location
}
