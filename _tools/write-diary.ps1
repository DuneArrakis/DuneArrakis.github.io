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

function Get-WritingTime([datetime]$Now) {
    # Include both whole hours so rounding can cross a period or midnight.
    $hour = $Now.Date.AddHours($Now.Hour)
    $nearest = 0
    foreach ($minute in 10,15,20,30,40,45,50,60) {
        if ($Now -lt $hour.AddMinutes(($nearest + $minute) / 2)) { break }
        $nearest = $minute
    }
    $time = $hour.AddMinutes($nearest)
    $period = if ($time.Hour -lt 6) { '凌晨' }
        elseif ($time.TimeOfDay -lt [timespan]'11:45:00') { '上午' }
        elseif ($time.Hour -lt 13) { '中午' }
        elseif ($time.Hour -lt 18) { '下午' }
        else { '晚上' }
    $h = $time.Hour % 12
    $hourText = if ($h -eq 0) { '十二' } elseif ($h -eq 2) { '两' } else { Get-ChineseNumber $h }
    $text = $period + $hourText + '点'
    if ($time.Minute) { $text += (Get-ChineseNumber $time.Minute) + '分' }
    return $text
}

function Add-DiarySection([string]$Diary, [string]$Opening) {
    $header = [regex]::Match($Diary, '(?ms)\A---[ \t]*\r?\n.*?^---[ \t]*(?=\r?$)')
    if (-not $header.Success) { throw '没有找到完整的日记头部，已保留原文件。' }
    $nl = if ($Diary.StartsWith("---`r`n")) { "`r`n" } else { "`n" }
    # Keep the lunar date, seasonal notes and any postscript together.
    $footer = [regex]::Match($Diary, '(?m)^[ \t]*<p align="right">[甲乙丙丁戊己庚辛壬癸][子丑寅卯辰巳午未申酉戌亥]闰?[正一二三四五六七八九十冬腊]+月')
    $end = if ($footer.Success) { $footer.Index } else { $Diary.Length }
    $before = $Diary.Substring(0, $end).TrimEnd([char[]]"`r`n")
    if ($before.Substring($header.Length).Trim()) { $before += "$nl$nl---" }
    return $before + ($nl * 2) + $Opening + ($nl * 4) + $Diary.Substring($end)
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
    $existing = @(Get-ChildItem -LiteralPath $posts -File -Filter "$iso-*.md" | Where-Object { Test-DiaryTag $_ } | Sort-Object Name)
    if ($existing.Count -gt 0) {
        $index = 0
        if ($existing.Count -gt 1) {
            for ($i = 0; $i -lt $existing.Count; $i++) { Write-Host "$($i + 1). $($existing[$i].BaseName)" }
            do { $choice = Read-Host '当天有多篇日记，输入要续写或打开的序号' }
            until ([int]::TryParse($choice, [ref]$index) -and $index -ge 1 -and $index -le $existing.Count)
            $index--
        }
        $target = $existing[$index].FullName
        Write-Host "续写 $($existing[$index].BaseName)（请先保存编辑器里的修改）"
    } elseif (Test-Path -LiteralPath $target) {
        throw '同名文件没有日记标签，已保留原文件。'
    }

    $prompt = '写作地点（回车或 1 实验室，2 寝室，也可直接输入地点'
    if ($existing.Count) { $prompt += '，0 仅打开不续写' }
    $place = (Read-Host ($prompt + '）')).Trim()
    if ($existing.Count -and $place -eq '0') { Open-Diary $target; return }
    if (-not $place -or $place -eq '1') { $place = '实验室' }
    elseif ($place -eq '2') { $place = '寝室' }
    $now = [TimeZoneInfo]::ConvertTimeBySystemTimeZoneId([datetime]::UtcNow, 'China Standard Time')
    $opening = "现在是$(Get-WritingTime $now)，记于$place。"
    Write-Host $opening

    $encoding = [Text.UTF8Encoding]::new($false, $true)
    if ($existing.Count) {
        $original = [IO.File]::ReadAllText($target, $encoding)
    } else {
        $stamp = Get-LunarStamp $date
        $original = @(
            '---', "title: $title", 'tags:', '- 日记', '---', ''
            ('<p align="right">{0}</p>' -f $stamp), ''
        ) -join [Environment]::NewLine
    }
    $body = Add-DiarySection $original $opening

    # Write a complete draft before replacing an existing file.
    $temporary = Join-Path $posts ('.' + [guid]::NewGuid().ToString() + '.tmp')
    try {
        [IO.File]::WriteAllText($temporary, $body, $encoding)
        if ($existing.Count) {
            if ([IO.File]::ReadAllText($target, $encoding) -cne $original) {
                throw '日记刚刚被修改，请重新运行脚本。'
            }
            # PowerShell 5.1 converts $null to an invalid empty backup path.
            [IO.File]::Replace($temporary, $target, [NullString]::Value)
        } else {
            [IO.File]::Move($temporary, $target)
        }
    } finally {
        if ([IO.File]::Exists($temporary)) { [IO.File]::Delete($temporary) }
    }
    Open-Diary $target
} catch {
    [Console]::Error.WriteLine($_.Exception.Message)
    exit 1
}
