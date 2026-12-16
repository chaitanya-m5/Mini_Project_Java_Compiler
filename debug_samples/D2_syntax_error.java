// Debug 2: Syntax error (missing semicolon)
// Expected: parser stops at line 7 because the statement on line 6 has no ';'
public class SyntaxError {
    public static void main(String[] args) {
        int a = 5;
        int b = 3
        int sum = a + b;
        System.out.println(sum);
    }
}
