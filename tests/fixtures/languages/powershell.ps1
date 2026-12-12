using module Acme.Core
Import-Module Pester
. ./lib/common.ps1

function Get-Thing {
    param([string]$Name)
    # note
    Write-Host "x  y"
    $obj.Method(1)
    [Console]::WriteLine("a")
    Get-Item -Path $Name
}

function Plain { 1 }

class Store : Base, IRepo, IDisposable {
    [int]$Count = 0
    hidden [string]$secret
    static [string]$Tag = "t"

    Store() { $this.Init() }

    [int] Get([int]$id) {
        $text = @"
line one
  line two
"@
        return $this.Helper($id) + [Math]::Max(1, 2)
    }

    [void] Put([string]$k) { Write-Output $k }
}

enum Color { Red; Green }
