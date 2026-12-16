#include "GuidonStyle.h"

#include "Brushes/SlateImageBrush.h"
#include "Brushes/SlateNoResource.h"
#include "Brushes/SlateRoundedBoxBrush.h"
#include "Interfaces/IPluginManager.h"
#include "Styling/AppStyle.h"
#include "Styling/CoreStyle.h"

FLinearColor GuidonStyle::Hex(const TCHAR* InHex)
{
	return FLinearColor(FColor::FromHex(InHex));
}

FLinearColor GuidonStyle::WindowBackground() { return Hex(TEXT("#0b0d10")); }
FLinearColor GuidonStyle::ColumnBackground() { return Hex(TEXT("#101317")); }
FLinearColor GuidonStyle::CardBackground() { return Hex(TEXT("#101317")); } // --color-card (dark)
FLinearColor GuidonStyle::Border() { return Hex(TEXT("#23272f")); }
FLinearColor GuidonStyle::Text() { return Hex(TEXT("#e8eaed")); }
FLinearColor GuidonStyle::MutedText() { return Hex(TEXT("#8b93a1")); }
FLinearColor GuidonStyle::Accent() { return Hex(TEXT("#4d8dff")); }
FLinearColor GuidonStyle::Destructive() { return Hex(TEXT("#f87171")); }
FLinearColor GuidonStyle::MutedBackground() { return Hex(TEXT("#16191f")); } // --color-muted (dark)
FLinearColor GuidonStyle::Popover() { return Hex(TEXT("#14171c")); }
FLinearColor GuidonStyle::PopoverHover() { return Hex(TEXT("#1c1f26")); }

bool GuidonStyle::TryParseHex(const FString& InHex, FLinearColor& OutColor)
{
	FString Digits = InHex.TrimStartAndEnd();
	Digits.RemoveFromStart(TEXT("#"));
	if (Digits.Len() == 3)
	{
		Digits = FString::Printf(TEXT("%c%c%c%c%c%c"), Digits[0], Digits[0], Digits[1], Digits[1], Digits[2], Digits[2]);
	}
	if (Digits.Len() != 6)
	{
		return false;
	}
	for (const TCHAR Ch : Digits)
	{
		if (!FChar::IsHexDigit(Ch))
		{
			return false;
		}
	}
	OutColor = FLinearColor(FColor::FromHex(Digits));
	return true;
}

FLinearColor GuidonStyle::StatusColor(const FString& Status)
{
	if (Status == TEXT("todo") || Status == TEXT("ai_working")) return Hex(TEXT("#60a5fa"));
	if (Status == TEXT("in_progress")) return Hex(TEXT("#fbbf24"));
	if (Status == TEXT("review")) return Accent();
	if (Status == TEXT("done")) return Hex(TEXT("#34d399"));
	return MutedText(); // backlog, and any custom/unknown status without a colour
}

FLinearColor GuidonStyle::StatusColor(const FString& Status, const FString& HexOverride)
{
	FLinearColor Color;
	return TryParseHex(HexOverride, Color) ? Color : StatusColor(Status);
}

FLinearColor GuidonStyle::PriorityColor(const FString& Priority)
{
	if (Priority == TEXT("medium")) return Hex(TEXT("#60a5fa"));
	if (Priority == TEXT("high")) return Hex(TEXT("#fbbf24"));
	if (Priority == TEXT("critical")) return Hex(TEXT("#f87171"));
	return MutedText(); // low, and any custom/unknown priority without a colour
}

FLinearColor GuidonStyle::PriorityColor(const FString& Priority, const FString& HexOverride)
{
	FLinearColor Color;
	return TryParseHex(HexOverride, Color) ? Color : PriorityColor(Priority);
}

const FSlateBrush* GuidonStyle::WindowBrush()
{
	static const FSlateRoundedBoxBrush Brush(WindowBackground(), 0.f);
	return &Brush;
}

const FSlateBrush* GuidonStyle::ColumnBrush(bool bHighlighted)
{
	// rounded-xl, like the web board's columns
	static const FSlateRoundedBoxBrush Normal(ColumnBackground(), 12.f, Border(), 1.f);
	static const FSlateRoundedBoxBrush Highlighted(ColumnBackground(), 12.f, Accent(), 1.f);
	return bHighlighted ? &Highlighted : &Normal;
}

const FSlateBrush* GuidonStyle::CardBrush(bool bSelected)
{
	// rounded-lg, like the web board's cards
	static const FSlateRoundedBoxBrush Normal(CardBackground(), 8.f, Border(), 1.f);
	static const FSlateRoundedBoxBrush Selected(CardBackground(), 8.f, Accent(), 1.f);
	return bSelected ? &Selected : &Normal;
}

const FSlateBrush* GuidonStyle::PillBrush()
{
	static const FSlateRoundedBoxBrush Brush(MutedBackground(), 4.f, Border(), 1.f);
	return &Brush;
}

const FSlateBrush* GuidonStyle::ErrorBrush()
{
	static const FSlateRoundedBoxBrush Brush(Hex(TEXT("#2a1215")), 6.f, Destructive(), 1.f);
	return &Brush;
}

const FSlateBrush* GuidonStyle::DotBrush(const FLinearColor& Color)
{
	// Keyed by the 8-bit colour: a handful of entries per session, heap-allocated so pointers stay valid across rehashes.
	static TMap<FString, TUniquePtr<FSlateRoundedBoxBrush>> Brushes;
	TUniquePtr<FSlateRoundedBoxBrush>& Brush = Brushes.FindOrAdd(Color.ToFColor(true).ToHex());
	if (!Brush)
	{
		Brush = MakeUnique<FSlateRoundedBoxBrush>(Color, 4.f, FVector2D(8.f, 8.f));
	}
	return Brush.Get();
}

const FSlateBrush* GuidonStyle::PriorityDotBrush(const FLinearColor& Color)
{
	static TMap<FString, TUniquePtr<FSlateRoundedBoxBrush>> Brushes;
	TUniquePtr<FSlateRoundedBoxBrush>& Brush = Brushes.FindOrAdd(Color.ToFColor(true).ToHex());
	if (!Brush)
	{
		Brush = MakeUnique<FSlateRoundedBoxBrush>(Color, 3.f, FVector2D(6.f, 6.f));
	}
	return Brush.Get();
}

const FSlateBrush* GuidonStyle::DividerBrush()
{
	static const FSlateRoundedBoxBrush Brush(Border(), 0.f);
	return &Brush;
}

const FSlateBrush* GuidonStyle::DitherBrush()
{
	// scripts/plugin-dither.mjs writes this one already 3x (the site's pixel size): Slate filters brushes bilinearly.
	static const TUniquePtr<FSlateBrush> Brush = []() -> TUniquePtr<FSlateBrush>
	{
		const TSharedPtr<IPlugin> Plugin = IPluginManager::Get().FindPlugin(TEXT("Guidon"));
		if (!Plugin.IsValid())
		{
			return MakeUnique<FSlateNoResource>(); // plain background
		}
		return MakeUnique<FSlateImageBrush>(Plugin->GetBaseDir() / TEXT("Resources/dither-dark.png"), FVector2D(2562.f, 1440.f));
	}();
	return Brush.Get();
}

const FComboBoxStyle& GuidonStyle::ComboBox()
{
	static const FComboBoxStyle Style = []()
	{
		FComboBoxStyle Combo = FAppStyle::Get().GetWidgetStyle<FComboBoxStyle>("ComboBox");
		FComboButtonStyle Button = Combo.ComboButtonStyle;
		Button.SetButtonStyle(FButtonStyle(Button.ButtonStyle)
			.SetNormal(FSlateRoundedBoxBrush(WindowBackground(), 8.f, Border(), 1.f))
			.SetHovered(FSlateRoundedBoxBrush(WindowBackground(), 8.f, Hex(TEXT("#2f343e")), 1.f))
			.SetPressed(FSlateRoundedBoxBrush(WindowBackground(), 8.f, Accent(), 1.f))
			.SetNormalForeground(Text())
			.SetHoveredForeground(Text())
			.SetPressedForeground(Text())
			.SetNormalPadding(FMargin(10.f, 6.f))
			.SetPressedPadding(FMargin(10.f, 6.f)));
		Button.SetMenuBorderBrush(FSlateRoundedBoxBrush(Popover(), 8.f, Border(), 1.f));
		Button.SetMenuBorderPadding(FMargin(4.f));
		Combo.SetComboButtonStyle(Button);
		Combo.SetMenuRowPadding(FMargin(8.f, 6.f));
		return Combo;
	}();
	return Style;
}

const FTableRowStyle& GuidonStyle::ComboRow()
{
	static const FTableRowStyle Style = []()
	{
		const FSlateRoundedBoxBrush Hover(PopoverHover(), 4.f);
		const FSlateNoResource None;
		return FTableRowStyle(FAppStyle::Get().GetWidgetStyle<FTableRowStyle>("ComboBox.Row"))
			.SetEvenRowBackgroundBrush(None)
			.SetOddRowBackgroundBrush(None)
			.SetEvenRowBackgroundHoveredBrush(Hover)
			.SetOddRowBackgroundHoveredBrush(Hover)
			.SetActiveBrush(Hover)
			.SetActiveHoveredBrush(Hover)
			.SetInactiveBrush(Hover)
			.SetInactiveHoveredBrush(Hover)
			.SetTextColor(Text())
			.SetSelectedTextColor(Text());
	}();
	return Style;
}

const FButtonStyle& GuidonStyle::PrimaryButton()
{
	static const FButtonStyle Style = FButtonStyle()
		.SetNormal(FSlateRoundedBoxBrush(Accent(), 6.f))
		.SetHovered(FSlateRoundedBoxBrush(Hex(TEXT("#6ea3ff")), 6.f))
		.SetPressed(FSlateRoundedBoxBrush(Hex(TEXT("#3a76e6")), 6.f))
		.SetDisabled(FSlateRoundedBoxBrush(Border(), 6.f))
		.SetNormalForeground(Hex(TEXT("#05142e")))
		.SetHoveredForeground(Hex(TEXT("#05142e")))
		.SetPressedForeground(Hex(TEXT("#05142e")))
		.SetDisabledForeground(MutedText())
		.SetNormalPadding(FMargin(12.f, 5.f))
		.SetPressedPadding(FMargin(12.f, 6.f, 12.f, 4.f));
	return Style;
}

const FButtonStyle& GuidonStyle::DestructiveButton()
{
	static const FButtonStyle Style = FButtonStyle()
		.SetNormal(FSlateRoundedBoxBrush(WindowBackground(), 6.f, Border(), 1.f))
		.SetHovered(FSlateRoundedBoxBrush(Hex(TEXT("#2a1215")), 6.f, Destructive(), 1.f))
		.SetPressed(FSlateRoundedBoxBrush(Hex(TEXT("#2a1215")), 6.f, Destructive(), 1.f))
		.SetDisabled(FSlateRoundedBoxBrush(WindowBackground(), 6.f, Border(), 1.f))
		.SetNormalForeground(Destructive())
		.SetHoveredForeground(Destructive())
		.SetPressedForeground(Destructive())
		.SetDisabledForeground(MutedText())
		.SetNormalPadding(FMargin(12.f, 5.f))
		.SetPressedPadding(FMargin(12.f, 6.f, 12.f, 4.f));
	return Style;
}

FSlateFontInfo GuidonStyle::Font(int32 Size, bool bBold)
{
	return FCoreStyle::GetDefaultFontStyle(bBold ? "Bold" : "Regular", Size);
}
