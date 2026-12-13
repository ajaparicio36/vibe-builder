import java.nio.file.Files;
import java.nio.file.Path;
import java.util.ArrayList;
import java.util.List;
import net.minecraft.SharedConstants;
import net.minecraft.core.registries.BuiltInRegistries;
import net.minecraft.server.Bootstrap;
import net.minecraft.world.level.block.Block;

/**
 * Writes "<block id>\t<block class simple name>" per registered block to args[0].
 * The 26.4 blocks report has no definition.type, so the Java class is the only block "type" there is.
 */
public final class BlockClasses {
    public static void main(String[] args) throws Exception {
        SharedConstants.tryDetectVersion();
        Bootstrap.bootStrap();
        List<String> lines = new ArrayList<>();
        for (Block block : BuiltInRegistries.BLOCK) {
            Class<?> c = block.getClass();
            while (c.getSimpleName().isEmpty()) c = c.getSuperclass(); // anonymous subclass
            lines.add(BuiltInRegistries.BLOCK.getKey(block) + "\t" + c.getSimpleName());
        }
        Files.write(Path.of(args[0]), lines);
    }
}
