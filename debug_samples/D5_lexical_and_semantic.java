// Debug 5: Lexical + semantic diagnostics together
// Expected: one lexical error, then semantic errors from the type checker
public class MixedDiagnostics {
    public static void main(String[] args) {
        int x = 10 @ ;
        int y = x + undefinedValue;
        boolean ok = 7;
        System.out.println(y);
    }
}
