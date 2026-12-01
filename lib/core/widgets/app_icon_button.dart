import 'package:flutter/material.dart';

import '../theme/app_colors.dart';

enum OrbitIconButtonVariant { primary, secondary, ghost }

class OrbitIconButton extends StatelessWidget {
  final IconData icon;
  final VoidCallback? onTap;
  final OrbitIconButtonVariant variant;
  final double size;
  final double iconSize;
  final String? tooltip;
  final bool isLoading;

  const OrbitIconButton({
    super.key,
    required this.icon,
    this.onTap,
    this.variant = OrbitIconButtonVariant.secondary,
    this.size = 56,
    this.iconSize = 24,
    this.tooltip,
    this.isLoading = false,
  });

  bool get _isDisabled => onTap == null || isLoading;

  Color get _backgroundColor {
    if (onTap == null && !isLoading) {
      return variant == OrbitIconButtonVariant.ghost
          ? Colors.transparent
          : AppColors.elevatedSurface.withValues(alpha: 0.5);
    }

    switch (variant) {
      case OrbitIconButtonVariant.primary:
        return AppColors.primary;

      case OrbitIconButtonVariant.secondary:
        return AppColors.surface;

      case OrbitIconButtonVariant.ghost:
        return Colors.transparent;
    }
  }

  Color get _iconColor {
    if (onTap == null && !isLoading) {
      return AppColors.textSecondary.withValues(alpha: 0.5);
    }

    switch (variant) {
      case OrbitIconButtonVariant.primary:
        return AppColors.onPrimary;

      case OrbitIconButtonVariant.secondary:
        return AppColors.primary;

      case OrbitIconButtonVariant.ghost:
        return AppColors.textSecondary;
    }
  }

  BorderSide get _borderSide {
    if (variant != OrbitIconButtonVariant.secondary) {
      return BorderSide.none;
    }

    return BorderSide(
      color: AppColors.border.withValues(
        alpha: onTap == null && !isLoading ? 0.5 : 1,
      ),
    );
  }

  @override
  Widget build(BuildContext context) {
    return IconButton(
      onPressed: _isDisabled ? null : onTap,
      tooltip: tooltip,
      iconSize: iconSize,
      style: IconButton.styleFrom(
        backgroundColor: _backgroundColor,
        disabledBackgroundColor: _backgroundColor,
        foregroundColor: _iconColor,
        disabledForegroundColor: _iconColor,
        fixedSize: Size.square(size),
        minimumSize: Size.square(size),
        padding: EdgeInsets.zero,
        side: _borderSide,
        shape: const CircleBorder(),
      ),
      icon: isLoading
          ? SizedBox(
              width: iconSize,
              height: iconSize,
              child: CircularProgressIndicator(
                strokeWidth: 2,
                color: _iconColor,
              ),
            )
          : Icon(icon),
    );
  }
}
