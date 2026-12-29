package dev.vibebuilder.client.mixin;

import com.llamalad7.mixinextras.injector.ModifyExpressionValue;
import dev.vibebuilder.client.library.PlacementControls;
import net.minecraft.client.MouseHandler;
import org.joml.Vector2i;
import org.spongepowered.asm.mixin.Mixin;
import org.spongepowered.asm.mixin.injection.At;

/** Scrolling with the shave key held moves the hologram's top layer instead of the hotbar. */
@Mixin(MouseHandler.class)
public abstract class MouseHandlerMixin {
	/** Only reached in game with no screen open; vanilla does nothing for a (0, 0) wheel. */
	@ModifyExpressionValue(method = "onScroll", at = @At(value = "INVOKE",
		target = "Lnet/minecraft/client/ScrollWheelHandler;onMouseScroll(DD)Lorg/joml/Vector2i;"))
	private Vector2i vibebuilder$shaveLayers(Vector2i wheel) {
		return PlacementControls.onScroll(wheel.y) ? new Vector2i() : wheel;
	}
}
