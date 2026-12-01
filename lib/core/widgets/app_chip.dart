import 'package:flutter/material.dart';

import '../theme/app_colors.dart';
import '../theme/app_text_styles.dart';
import '../constants/app_radius.dart';
import '../constants/app_spacing.dart';

class OrbitChip extends StatelessWidget {
  final String label;
  final bool selected;
  final ValueChanged<bool>? onSelected;
  final VoidCallback? onDeleted;

  const OrbitChip({
    super.key,
    required this.label,
    this.selected = false,
    this.onSelected,
    this.onDeleted,
  });

  Color get _backgroundColor =>
      selected ? AppColors.primary : AppColors.elevatedSurface;

  Color get _foregroundColor =>
      selected ? AppColors.onPrimary : AppColors.textPrimary;

  @override
  Widget build(BuildContext context) {
    final shape = RoundedRectangleBorder(
      borderRadius: BorderRadius.circular(AppRadius.chip),
    );

    final labelStyle = AppTextStyles.chip.copyWith(color: _foregroundColor);

    const padding = EdgeInsets.symmetric(
      horizontal: AppSpacing.sm,
      vertical: AppSpacing.xs,
    );

    // REMOVABLE CHIP
    if (onDeleted != null) {
      return InputChip(
        label: Text(label),
        labelStyle: labelStyle,
        backgroundColor: _backgroundColor,
        selectedColor: AppColors.primary,
        selected: selected,
        onDeleted: onDeleted,
        onSelected: onSelected,
        showCheckmark: false,
        deleteIcon: const Icon(Icons.close_rounded, size: 16),
        deleteIconColor: _foregroundColor,
        padding: padding,
        shape: shape,
        side: BorderSide.none,
        elevation: 0,
        pressElevation: 0,
        surfaceTintColor: Colors.transparent,
      );
    }

    // SELECTABLE CHIP
    if (onSelected != null) {
      return ChoiceChip(
        label: Text(label),
        selected: selected,
        onSelected: onSelected,
        labelStyle: labelStyle,
        backgroundColor: _backgroundColor,
        selectedColor: AppColors.primary,
        showCheckmark: false,
        padding: padding,
        shape: shape,
        side: BorderSide.none,
        elevation: 0,
        pressElevation: 0,
        surfaceTintColor: Colors.transparent,
      );
    }

    // STATIC CHIP
    return Chip(
      label: Text(label),
      labelStyle: labelStyle,
      backgroundColor: _backgroundColor,
      padding: padding,
      shape: shape,
      side: BorderSide.none,
      elevation: 0,
      surfaceTintColor: Colors.transparent,
      visualDensity: VisualDensity.compact,
      materialTapTargetSize: MaterialTapTargetSize.shrinkWrap,
    );
  }
}
