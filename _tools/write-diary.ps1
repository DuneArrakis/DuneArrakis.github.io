# Windows PowerShell 5.1 reads this script as UTF-8 with BOM.
$ErrorActionPreference = 'Stop'
$posts = Join-Path (Split-Path -Parent $PSScriptRoot) '_posts'
$culture = [Globalization.CultureInfo]::InvariantCulture
$calendar = [Globalization.ChineseLunisolarCalendar]::new()

function Get-ChineseNumber([int]$Number) {
    $digits = '零一二三四五六七八九'
    if ($Number -lt 10) { return [string]$digits[$Number] }
    $tens = [math]::Floor($Number / 10)
    $text = if ($tens -eq 1) { '十' } else { [string]$digits[$tens] + '十' }
    if ($Number % 10) { $text += $digits[$Number % 10] }
    return $text
}

function Get-LunarStamp([datetime]$Date) {
    $year = $calendar.GetYear($Date)
    $cycle = $calendar.GetSexagenaryYear($Date)
    $ganzhi = [string]'甲乙丙丁戊己庚辛壬癸'[($cycle - 1) % 10] + '子丑寅卯辰巳午未申酉戌亥'[($cycle - 1) % 12]
    $month = $calendar.GetMonth($Date)
    $leap = $calendar.GetLeapMonth($year)
    $prefix = if ($month -eq $leap) { '闰' } else { '' }
    if ($leap -gt 0 -and $month -ge $leap) { $month-- }
    $months = '正月','二月','三月','四月','五月','六月','七月','八月','九月','十月','冬月','腊月'
    $day = $calendar.GetDayOfMonth($Date)
    $dayText = if ($day -le 10) { '初' + (Get-ChineseNumber $day) }
        elseif ($day -gt 20 -and $day -lt 30) { '廿' + (Get-ChineseNumber ($day - 20)) }
        else { Get-ChineseNumber $day }
    return $ganzhi + $prefix + $months[$month - 1] + $dayText
}

function Test-DiaryTag($File) {
    $lines = [IO.File]::ReadAllLines($File.FullName)
    if ($lines.Count -lt 2 -or $lines[0] -ne '---') { return $false }
    $inTags = $false
    foreach ($line in $lines[1..($lines.Count - 1)]) {
        if ($line -eq '---') { break }
        if ($line -match '^tags:\s*(.*)$') {
            $inTags = $true
            if (($Matches[1] -split '[\s,\[\]''"]+') -contains '日记') { return $true }
        } elseif ($inTags -and $line -match '^\s*-\s*[''"]?日记[''"]?\s*(?:#.*)?$') {
            return $true
        } elseif ($line -match '^\w+[\w-]*:') {
            $inTags = $false
        }
    }
    return $false
}

function Open-Diary([string]$Path) {
    Write-Host "打开日记 $Path"
    try { Invoke-Item -LiteralPath $Path -ErrorAction Stop }
    catch { Start-Process notepad.exe -ArgumentList ('"{0}"' -f $Path) }
}

try {
    $today = [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([datetime]::UtcNow, 'China Standard Time').Date
    do {
        $date = $today
        $answer = (Read-Host "日记日期（回车选今天 $($today.ToString('yyyy-MM-dd'))，也可输入「昨天」或 YYYY-MM-DD）").Trim()
        if ($answer -in '昨天','昨日') { $date = $today.AddDays(-1) }
        elseif ($answer -and -not [datetime]::TryParseExact($answer, 'yyyy-MM-dd', $culture, 'None', [ref]$date)) {
            Write-Host '请输入有效日期，例如 2026-12-09。'
            continue
        }
        if ($date -lt $calendar.MinSupportedDateTime.Date -or $date -gt $calendar.MaxSupportedDateTime.Date) {
            Write-Host "农历可换算的日期为 $($calendar.MinSupportedDateTime.ToString('yyyy-MM-dd')) 至 $($calendar.MaxSupportedDateTime.ToString('yyyy-MM-dd'))。"
            continue
        }
        break
    } while ($true)

    $iso = $date.ToString('yyyy-MM-dd', $culture)
    $title = (Get-ChineseNumber $date.Month) + '月' + (Get-ChineseNumber $date.Day) + '日记'
    $target = Join-Path $posts "$iso-$title.md"
    if (Test-Path -LiteralPath $target -PathType Leaf) { Open-Diary $target; return }
    $existing = @(Get-ChildItem -LiteralPath $posts -File -Filter "$iso-*.md" | Where-Object { Test-DiaryTag $_ } | Sort-Object Name)
    if ($existing.Count -gt 0) {
        $index = 0
        if ($existing.Count -gt 1) {
            for ($i = 0; $i -lt $existing.Count; $i++) { Write-Host "$($i + 1). $($existing[$i].BaseName)" }
            do { $choice = Read-Host '当天有多篇日记，输入要打开的序号' }
            until ([int]::TryParse($choice, [ref]$index) -and $index -ge 1 -and $index -le $existing.Count)
            $index--
        }
        Open-Diary $existing[$index].FullName
        return
    }

    $stamp = Get-LunarStamp $date
    $body = @"
---
title: $title
tags:
- 日记
---



<p align="right">$stamp</p>
"@
    # Publish the complete draft atomically if two windows open the same day.
    $temporary = Join-Path $posts ('.' + [guid]::NewGuid().ToString() + '.tmp')
    try {
        [IO.File]::WriteAllText($temporary, $body + [Environment]::NewLine, [Text.UTF8Encoding]::new($false))
        try { [IO.File]::Move($temporary, $target) }
        catch [IO.IOException] { if (-not [IO.File]::Exists($target)) { throw } }
    } finally {
        if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
    }
    Open-Diary $target
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
