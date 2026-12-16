// Debug 4: Runtime error (division by zero decided at run time)
// Expected: compiles cleanly, Mini JVM throws ArithmeticException
public class RuntimeError {
    public static void main(String[] args) {
        int d = 3;
        while (d > 0) {
            d = d - 1;
        }
        int result = 100 / d;
        System.out.println(result);
    }
}
