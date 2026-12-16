// Debug 3: Several semantic errors in one program
// Expected: duplicate variable, type mismatch, undeclared identifier, break outside loop
public class SemanticErrors {
    public static void main(String[] args) {
        int a = 5;
        int a = 6;
        boolean flag = 10;
        int total = missing + 1;
        break;
        System.out.println(a);
    }
}
