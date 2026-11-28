# 启动共享城市素材工坊（只监听本机 127.0.0.1:8787）
$ErrorActionPreference = "Stop"
Set-Location -LiteralPath $PSScriptRoot
$py = Get-Command python -ErrorAction SilentlyContinue
if (-not $py) { $py = Get-Command py -ErrorAction SilentlyContinue }
if (-not $py) { throw "找不到 Python，请先安装 Python 3。" }
Start-Process "http://127.0.0.1:8787/"
& $py.Source "server.py" @args
