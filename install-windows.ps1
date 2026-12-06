param(
    [string]$AppHome = $(if ($env:HERDR_APP_HOME) { $env:HERDR_APP_HOME } else { "$env:USERPROFILE\.config\herdr-app" }),
    [switch]$NoActivate
)
$ErrorActionPreference = 'Stop'
$AppHome = [IO.Path]::GetFullPath($AppHome)
function Invoke-FileRetry([scriptblock]$Action) {
    for ($attempt = 0; ; $attempt++) {
        try { return (& $Action) }
        catch {
            $errorCode = $_.Exception.HResult -band 65535
            if ($_.Exception.InnerException) { $errorCode = $_.Exception.InnerException.HResult -band 65535 }
            if ($errorCode -notin @(32, 33) -or $attempt -ge 49) { throw }
            Start-Sleep -Milliseconds 100
        }
    }
}
function Copy-ManagedFile([string]$From, [string]$To) {
    if ((Test-Path -LiteralPath $To -PathType Leaf) -and (Get-FileHash -LiteralPath $From).Hash -eq (Get-FileHash -LiteralPath $To).Hash) { return }
    $bytes = [IO.File]::ReadAllBytes($From)
    Invoke-FileRetry { [IO.File]::WriteAllBytes($To, $bytes) }
}
$versionText = (herdr-app --version | Out-String).Trim()
if ($LASTEXITCODE -ne 0 -or $versionText -notmatch 'herdr-app (\d+\.\d+\.\d+)') { throw 'Cannot determine the Herdr version.' }
$herdrVersion = $Matches[1]
if ([version]$herdrVersion -lt [version]'0.1.13') { throw 'Herdr 0.1.13 or later is required.' }
$source = Join-Path $PSScriptRoot 'mods\files-workspace'
$keysPath = Join-Path $AppHome 'keys.json'
if (!(Test-Path -LiteralPath $keysPath)) { throw 'Start Herdr once before installing.' }
$keys = Get-Content -LiteralPath $keysPath -Raw | ConvertFrom-Json
$section = $keys.'mod:files-workspace'
if (!$section) { $section = [pscustomobject]@{}; $keys | Add-Member -NotePropertyName 'mod:files-workspace' -NotePropertyValue $section }
foreach ($key in @('ctrl-s', 'cmd-s')) {
    if ($section.$key -and $section.$key -ne 'files-workspace.save') { throw "Existing $key binding conflicts; merge keys.json manually." }
    $section | Add-Member -NotePropertyName $key -NotePropertyValue 'files-workspace.save' -Force
}
foreach ($binding in @(@('ctrl-f', 'find'), @('cmd-f', 'find'), @('ctrl-h', 'replace'), @('cmd-alt-f', 'replace'))) {
    $key = $binding[0]; $command = 'files-workspace.' + $binding[1]
    if ($section.$key -and $section.$key -ne $command) { throw "Existing $key binding conflicts; merge keys.json manually." }
    $section | Add-Member -NotePropertyName $key -NotePropertyValue $command -Force
}
# Validate all modules before changing the installed files.
$headerSource = Join-Path $PSScriptRoot 'mods\files-workspace-header'
$agentsSource = Join-Path $PSScriptRoot 'mods\files-workspace-agents'
foreach ($modSource in @($source, $headerSource, $agentsSource)) {
    herdr-app check $modSource | Out-Host
    if ($LASTEXITCODE -ne 0) { throw "Source mod check failed: $modSource" }
}
$layoutPath = Join-Path $AppHome 'layouts\files-workspace.json'
# Build the new layout in memory. Never edit the shipped main layout.
if (Test-Path -LiteralPath $layoutPath) {
    $layout = Get-Content -LiteralPath $layoutPath -Raw | ConvertFrom-Json
} else {
    $basePath = Join-Path $AppHome 'layouts\main.json'
    if (!(Test-Path -LiteralPath $basePath)) { throw 'Start Herdr once to create the main layout.' }
    $layout = Get-Content -LiteralPath $basePath -Raw | ConvertFrom-Json
    $layout | Add-Member -NotePropertyName cloned_from -NotePropertyValue ([pscustomobject]@{name='main';version=$herdrVersion}) -Force
}
$script:filesBlocks = 0
$script:headerBlocks = 0
function Connect-Workspace($node) {
    if ($node.content.mod -in @('files', 'files-workspace')) {
        $node.content.mod = 'files-workspace'; $script:filesBlocks++
    }
    if ($node.content.pane.header.content.mod -in @('pane', 'sheet-pane', 'files-workspace-header')) {
        $node.content.pane.header.content.mod = 'files-workspace-header'; $script:headerBlocks++
    }
    foreach ($child in $node.children) { Connect-Workspace $child }
}
Connect-Workspace $layout
if ([version]$herdrVersion -ge [version]'0.1.20' -and $layout.terminal_menu -in @($null, 'menu', 'files-workspace-agents')) {
    $layout | Add-Member -NotePropertyName terminal_menu -NotePropertyValue 'files-workspace-agents' -Force
}
if ([version]$herdrVersion -ge [version]'0.1.17' -and $null -eq $layout.link_handlers) {
    $layout | Add-Member -NotePropertyName link_handlers -NotePropertyValue @('files-workspace') -Force
} elseif ([version]$herdrVersion -ge [version]'0.1.17' -and 'files-workspace' -notin $layout.link_handlers) {
    $layout.link_handlers = @($layout.link_handlers) + 'files-workspace'
}
if (!$script:filesBlocks -or !$script:headerBlocks) { throw 'Layout lacks a Files block or pane header. No files changed; connect these in your custom layout first.' }
# Preserve the original active-tab block, its frame, and the independent Files panel.
# Custom layouts without the standard tab bar are left alone.
function Find-WorkspaceNode($node, [string]$id) {
    if ($node.id -eq $id) { return $node }
    foreach ($child in $node.children) { $found = Find-WorkspaceNode $child $id; if ($found) { return $found } }
}
$basePath = Join-Path $AppHome 'layouts\main.json'
if (Test-Path -LiteralPath $basePath) {
    $base = Get-Content -LiteralPath $basePath -Raw | ConvertFrom-Json
    foreach ($name in 'pane_gaps','sidebar_button','space_marks','helpers') {
        if (!$base.options.$name -or $layout.options.$name) { continue }
        if (!$layout.options) { $layout | Add-Member options ([pscustomobject]@{}) }
        $option = $base.options.$name
        if ($name -eq 'pane_gaps' -and !(Find-WorkspaceNode $layout 'sheet')) {
            $body = Find-WorkspaceNode $layout 'work-body'
            if ($body) {
                foreach ($choice in $option.set.PSObject.Properties) {
                    $choice.Value.PSObject.Properties.Remove('sheet')
                    $choice.Value | Add-Member 'work-body' ([pscustomobject]@{gap=[int]$choice.Name})
                }
                $option.set | Add-Member off ([pscustomobject]@{'work-body'=@{gap=0};main=@{content=@{pane=@{gap=0}}}})
            }
        }
        $layout.options | Add-Member $name $option
    }
    if ($base.options.sidebar_button) {
        foreach ($pair in @('brand sidebar-top workspace-chrome','sidebar-footer sidebar-footer workspace-chrome','spaces spaces spaces','agents agents agents')) {
            $oldId,$newId,$mod = $pair.Split(' ')
            $node = Find-WorkspaceNode $layout $oldId
            $source = Find-WorkspaceNode $base $newId
            if ($node.content.mod -eq $mod -and $source.content.mod -eq 'sheet-side') {
                $node.content = $source.content
            }
        }
        $body = Find-WorkspaceNode $layout 'work-body'
        $margin = Find-WorkspaceNode $base 'sheet-left-margin'
        if ($body -and $margin -and !(Find-WorkspaceNode $layout 'sheet-left-margin')) {
            $body.children = @($margin) + @($body.children)
        }
    }
}
function Connect-AgentGaps($node) {
    if ($node.id -like 'fw-agent-group-*') {
        foreach ($choice in $layout.options.pane_gaps.choices) {
            $value = $choice.value
            if ($value -notin 'off','4','8','12') { continue }
            $patches = $layout.options.pane_gaps.set
            if (!$patches) { continue }
            if (!$patches.$value) { $patches | Add-Member $value ([pscustomobject]@{}) }
            if (!$patches.$value.PSObject.Properties[$node.id]) {
                $gap = if ($value -eq 'off') { 0 } else { [int]$value }
                $patches.$value | Add-Member $node.id ([pscustomobject]@{gap=$gap})
            }
        }
    }
    foreach ($child in $node.children) { Connect-AgentGaps $child }
}
Connect-AgentGaps $layout
$sidePanel = Find-WorkspaceNode $layout 'panel'
$sidebar = Find-WorkspaceNode $layout 'sidebar'
if ($sidebar -and !(Find-WorkspaceNode $sidebar 'fw-favorites')) {
    $sidebar.children = @(foreach ($child in $sidebar.children) {
        if ($child.id -eq 'sidebar-lists') {
            [pscustomobject]@{id='fw-favorites';type='block';size=@{weight=0.55};min=76;
                content=@{mod='files-workspace-agents';props=@{role='favorites'}}}
        }
        $child
    })
}
# Let the shared Files/Changes panel shrink below the stock layout's minimum.
if ($sidePanel -and $sidePanel.min -eq 280 -and (Find-WorkspaceNode $sidePanel 'files')) {
    $sidePanel.min = 160
}
$tabsNode = Find-WorkspaceNode $layout 'tabs'
$mainNode = Find-WorkspaceNode $layout 'main'
if ($tabsNode.content.mod -in @('tabs', 'sheet-tabs', 'files-workspace-agents') -and $mainNode.content.tab -eq 'active') {
    $tabsNode.content.mod = 'files-workspace-agents'
    if (!(Find-WorkspaceNode $layout 'files-workspace-views')) {
        function Wrap-WorkspaceView($node) {
            if (!$node.children) { return }
            $node.children = @($node.children | ForEach-Object {
                if ($_ -eq $mainNode) {
                    [pscustomobject]@{id='files-workspace-views';type='stack';active=$mainNode.id;children=@($mainNode)}
                } else { Wrap-WorkspaceView $_; $_ }
            })
        }
        Wrap-WorkspaceView $layout
    }
}
# Retire only our old selection workaround; preserve user colors.
if ($layout.colors.selection -eq '#6699cc55') { $layout.colors.PSObject.Properties.Remove('selection') }

$manifestPath = Join-Path $AppHome 'data\files-workspace\install-manifest.json'
$oldFiles = @()
if (Test-Path -LiteralPath $manifestPath) { $oldFiles = @((Get-Content -LiteralPath $manifestPath -Raw | ConvertFrom-Json).files) }
# Only previous managed files inside the listed mod folders may be removed.
function Resolve-ManagedPath([string]$relative) {
    if ($relative -notmatch '^mods[\\/]files-workspace(?:-header|-agents)?[\\/]' -or $relative -match '(^|[\\/])\.\.([\\/]|$)' -or [IO.Path]::IsPathRooted($relative)) { throw "Invalid managed file path: $relative" }
    $resolved = [IO.Path]::GetFullPath((Join-Path $AppHome $relative))
    if (!$resolved.StartsWith($AppHome.TrimEnd('\') + '\', [StringComparison]::OrdinalIgnoreCase)) { throw "Managed file escapes app home: $relative" }
    return $resolved
}
$copies = @()
foreach ($name in @('files-workspace', 'files-workspace-header', 'files-workspace-agents')) {
    $modSource = Join-Path $PSScriptRoot "mods\$name"
    foreach ($file in Get-ChildItem -LiteralPath $modSource -File -Recurse) {
        $relative = "mods\$name\" + $file.FullName.Substring($modSource.Length + 1)
        $copies += [pscustomobject]@{ Source = $file.FullName; Relative = $relative; Target = (Resolve-ManagedPath $relative) }
    }
}
$newFiles = @($copies.Relative)
$stale = @($oldFiles | ForEach-Object { Resolve-ManagedPath $_ } | Where-Object { $_ -notin $copies.Target })
$touched = @($copies.Target) + $stale + @($keysPath, $manifestPath)
if ($layout) { $touched += $layoutPath }
$touched = @($touched | Select-Object -Unique)
$backup = Join-Path $AppHome ('backups\files-workspace-' + [Guid]::NewGuid().ToString('N'))
New-Item -ItemType Directory -Path $backup | Out-Null
$records = @()
foreach ($target in $touched) {
    $saved = Join-Path $backup $records.Count
    $exists = Test-Path -LiteralPath $target -PathType Leaf
    if ($exists) { Copy-Item -LiteralPath $target -Destination $saved }
    $records += [pscustomobject]@{ Target = $target; Backup = $saved; Existed = $exists }
}
$records | ConvertTo-Json -Depth 5 | Set-Content -LiteralPath (Join-Path $backup 'restore.json') -Encoding UTF8
try {
    # Publish dependencies before entry points to reduce hot-reload failures.
    foreach ($copy in $copies | Sort-Object { [IO.Path]::GetFileName($_.Target) -eq 'main.js' }) {
        New-Item -ItemType Directory -Path (Split-Path -Parent $copy.Target) -Force | Out-Null
        Copy-ManagedFile $copy.Source $copy.Target
    }
    foreach ($target in $stale) { if (Test-Path -LiteralPath $target -PathType Leaf) { Invoke-FileRetry { Remove-Item -LiteralPath $target -Force } } }
    Invoke-FileRetry { [IO.File]::WriteAllText($keysPath, ($keys | ConvertTo-Json -Depth 50), [Text.UTF8Encoding]::new($false)) }
    Invoke-FileRetry { [IO.File]::WriteAllText($layoutPath, ($layout | ConvertTo-Json -Depth 50), [Text.UTF8Encoding]::new($false)) }
    foreach ($name in @('files-workspace', 'files-workspace-header', 'files-workspace-agents')) {
        herdr-app check (Join-Path $AppHome "mods\$name") | Out-Host
        if ($LASTEXITCODE -ne 0) { throw "Installed mod check failed: $name" }
    }
    New-Item -ItemType Directory -Path (Split-Path -Parent $manifestPath) -Force | Out-Null
    [IO.File]::WriteAllText($manifestPath, (@{files=$newFiles} | ConvertTo-Json -Depth 5), [Text.UTF8Encoding]::new($false))
} catch {
    $failure = $_
    $restoreErrors = @()
    foreach ($record in $records | Sort-Object { [IO.Path]::GetFileName($_.Target) -eq 'main.js' }) {
        try {
            if ($record.Existed) { Copy-ManagedFile $record.Backup $record.Target }
            elseif (Test-Path -LiteralPath $record.Target -PathType Leaf) { Invoke-FileRetry { Remove-Item -LiteralPath $record.Target -Force } }
        } catch { $restoreErrors += $_.Exception.Message }
    }
    if ($restoreErrors.Count) { throw "Install failed: $failure. Restore errors: $($restoreErrors -join '; '). Backup: $backup" }
    throw "Install failed; previous files restored. $failure Backup: $backup"
}
Write-Output "Herdr Files Workspace installed. Backup: $backup"
if (!$NoActivate) {
    $oldAppHome = $env:HERDR_APP_HOME
    try {
        $env:HERDR_APP_HOME = $AppHome
        herdr-app do layout.switch --name files-workspace | Out-Host
        if ($LASTEXITCODE -ne 0) { throw 'Files are installed, but layout activation failed. Start Herdr and run: herdr-app do layout.switch --name files-workspace' }
    } finally { $env:HERDR_APP_HOME = $oldAppHome }
}
Write-Output 'Layout: files-workspace. Modules: files-workspace, files-workspace-header, files-workspace-agents. Shortcuts: Save, Find, Replace.'
